import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { supabase } from '../lib/supabase';
import ParticipantsModal from './ParticipantsModal';

const CATEGORIES = ['Tous', '☕ Café', '🍸 Apéro', '🎵 Concert', '🥾 Randonnée', '🍽️ Food', '⚽ Sport'];
const CATEGORY_VALUES: Record<string, string> = {
  '☕ Café': 'coffee',
  '🍸 Apéro': 'aperitif',
  '🎵 Concert': 'concert',
  '🥾 Randonnée': 'hike',
  '🍽️ Food': 'food',
  '⚽ Sport': 'sport',
};
const categoryValue = (label: string) => CATEGORY_VALUES[label] ?? null;

type Moment = {
  id: string;
  creator_id: string;
  meeting_place: string | null;
  meeting_address: string | null;
  title: string;
  description: string | null;
  category: string;
  starts_at: string;
  ends_at: string;
  max_participants: number;
  participant_count: number;
  status: string;
  latitude: number;
  longitude: number;
};

export default function FeedScreen() {
  const navigation = useNavigation<any>();
  const [moments, setMoments] = useState<Moment[]>([]);
  const [joined, setJoined] = useState<Set<string>>(new Set());
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [managingId, setManagingId] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Moment | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editCategory, setEditCategory] = useState('coffee');
  const [editCapacity, setEditCapacity] = useState('6');
  const [filter, setFilter] = useState('Tous');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const loadRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++loadRequest.current;
    const { data: { user } } = await supabase.auth.getUser();
    const category = categoryValue(filter);
    let query = supabase.from('moments').select('*').in('status', ['open', 'full', 'started']).order('starts_at', { ascending: true });
    if (category) query = query.eq('category', category);
    const [{ data, error }, { data: participantRows }, { data: removedRows, error: removalError }] = await Promise.all([
      query,
      user ? supabase.from('moment_participants').select('moment_id').eq('user_id', user.id) : Promise.resolve({ data: [] as { moment_id: string }[] }),
      user ? supabase.from('moment_removed_participants').select('moment_id').eq('user_id', user.id) : Promise.resolve({ data: [] as { moment_id: string }[], error: null }),
    ]);
    if (request !== loadRequest.current) return;
    setCurrentUserId(user?.id ?? null);
    if (error) Alert.alert('Impossible de charger les Moments', error.message);
    setMoments((data as Moment[]) ?? []);
    setJoined(new Set((participantRows ?? []).map((row) => row.moment_id)));
    if (!removalError) setRemoved(new Set((removedRows ?? []).map((row) => row.moment_id)));
    setLoading(false);
  }, [filter]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  useEffect(() => {
    const channel = supabase.channel('feed-moments')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'moments' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'moment_participants' }, load)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [load]);

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const join = async (id: string) => {
    setPendingId(id);
    try {
      const { data, error } = await supabase.rpc('join_moment', { p_moment_id: id });
      if (error) throw error;
      setJoined((old) => new Set(old).add(id));
      if (typeof data?.room_id === 'string') {
        navigation.navigate('ChatThread', { roomId: data.room_id });
      } else {
        navigation.navigate('Chat');
      }
      await load();
    } catch (error: any) {
      Alert.alert('Moment indisponible', error?.message ?? 'Une erreur est survenue.');
    } finally {
      setPendingId(null);
    }
  };

  const changeParticipation = async (id: string, action: 'leave_moment' | 'cancel_moment') => {
    setPendingId(id);
    try {
      const { error } = await supabase.rpc(action, { p_moment_id: id });
      if (error) throw error;
      await load();
    } catch (error: any) {
      Alert.alert('Action impossible', error?.message ?? 'Une erreur est survenue.');
    } finally {
      setPendingId(null);
    }
  };

  const confirmAction = (moment: Moment, isHost: boolean) => {
    const label = isHost ? 'Annuler le Moment' : 'Quitter le Moment';
    Alert.alert(label, isHost ? 'Le Moment ne sera plus disponible. La conversation sera conservée.' : 'Tu ne feras plus partie du Moment ni de sa conversation.', [
      { text: 'Retour', style: 'cancel' },
      { text: label, style: 'destructive', onPress: () => { void changeParticipation(moment.id, isHost ? 'cancel_moment' : 'leave_moment'); } },
    ]);
  };

  const reportMoment = async (moment: Moment, reason: 'unsafe' | 'other') => {
    const { error } = await supabase.rpc('report_moment', { p_moment_id: moment.id, p_reason: reason });
    Alert.alert(error ? 'Signalement impossible' : 'Signalement enregistré', error?.message ?? 'Le signalement sera examiné par la modération.');
  };

  const blockHost = (moment: Moment) => {
    Alert.alert('Bloquer cet utilisateur ?', 'Ses Moments et ses messages seront masqués. Les conversations de groupe communes peuvent rester.', [
      { text: 'Retour', style: 'cancel' },
      { text: 'Bloquer', style: 'destructive', onPress: async () => {
        const { error } = await supabase.rpc('block_user', { p_user_id: moment.creator_id });
        if (error) { Alert.alert('Blocage impossible', error.message); return; }
        setMoments((old) => old.filter((m) => m.creator_id !== moment.creator_id));
        await load();
        Alert.alert('Utilisateur bloqué');
      } },
    ]);
  };

  const safetyMenu = (moment: Moment) => {
    Alert.alert('Sécurité', 'Choisis une action.', [
      { text: 'Signaler', onPress: () => Alert.alert('Pourquoi signaler ce Moment ?', '', [
        { text: 'Danger ou contenu inapproprié', onPress: () => { void reportMoment(moment, 'unsafe'); } },
        { text: 'Autre motif', onPress: () => { void reportMoment(moment, 'other'); } },
        { text: 'Retour', style: 'cancel' },
      ]) },
      { text: 'Bloquer l’organisateur', style: 'destructive', onPress: () => blockHost(moment) },
      { text: 'Retour', style: 'cancel' },
    ]);
  };

  const startEditing = (moment: Moment) => {
    setEditTitle(moment.title);
    setEditDescription(moment.description ?? '');
    setEditCategory(moment.category);
    setEditCapacity(String(moment.max_participants));
    setEditing(moment);
  };

  const saveEdit = async () => {
    if (!editing) return;
    const capacity = Number(editCapacity);
    if (!editTitle.trim() || !Number.isInteger(capacity) || capacity < 2 || capacity > 20) {
      Alert.alert('Informations invalides', 'Saisis un titre et un nombre de participants entre 2 et 20.');
      return;
    }
    setPendingId(editing.id);
    try {
      const { error } = await supabase.rpc('edit_moment', {
        p_moment_id: editing.id, p_title: editTitle.trim(), p_description: editDescription.trim(),
        p_category: editCategory, p_max_participants: capacity,
      });
      if (error) throw error;
      setEditing(null);
      await load();
    } catch (error: any) {
      Alert.alert('Modification impossible', error?.message ?? 'Une erreur est survenue.');
    } finally {
      setPendingId(null);
    }
  };

  const header = useMemo(() => (
    <>
      <View style={styles.hero}>
        <View>
          <Text style={styles.kicker}>CLOSEUP</Text>
          <Text style={styles.title}>Des plans, pas des likes.</Text>
          <Text style={styles.subtitle}>Trouve des personnes autour de toi et rejoins un vrai Moment.</Text>
        </View>
      </View>
      <FlatList
        horizontal
        data={CATEGORIES}
        keyExtractor={(item) => item}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filters}
        renderItem={({ item }) => (
          <Pressable onPress={() => setFilter(item)} style={[styles.filter, filter === item && styles.filterActive]}>
            <Text style={[styles.filterText, filter === item && styles.filterTextActive]}>{item}</Text>
          </Pressable>
        )}
      />
      <Text style={styles.sectionTitle}>Près de toi</Text>
    </>
  ), [filter]);

  const managedMoment = moments.find((moment) => moment.id === managingId);

  return (
    <View style={styles.container}>
      {loading ? <ActivityIndicator style={styles.loader} /> : null}
      <FlatList
        data={moments}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        ListEmptyComponent={!loading ? <Text style={styles.empty}>Aucun Moment ouvert dans cette catégorie.</Text> : undefined}
        renderItem={({ item }) => {
          const isJoined = joined.has(item.id);
          const isHost = currentUserId === item.creator_id;
          const isRemoved = removed.has(item.id);
          const disabled = !currentUserId || pendingId !== null || isRemoved || (!isHost && !isJoined && item.status !== 'open');
          return (
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.category}>{item.category}</Text>
                <Text style={styles.status}>{item.status === 'full' ? 'Complet' : item.status === 'started' ? 'En cours' : 'Ouvert'}</Text>
              </View>
              <Text style={styles.cardTitle}>{item.title}</Text>
              {!!item.description && <Text style={styles.description} numberOfLines={2}>{item.description}</Text>}
              {item.meeting_place ? <Text style={styles.description}>📍 {item.meeting_address?.startsWith(item.meeting_place) ? item.meeting_address : [item.meeting_place, item.meeting_address].filter(Boolean).join(' — ')}</Text> : <Text style={styles.description}>Adresse non renseignée</Text>}
              <Text style={styles.date}>{format(new Date(item.starts_at), "EEEE d MMMM • HH'h'", { locale: fr })}</Text>
              <View style={styles.cardBottom}>
                <Text style={styles.meta}>{item.participant_count ?? '—'}/{item.max_participants} invités inscrits</Text>
                <Pressable disabled={disabled} onPress={() => isHost || isJoined ? confirmAction(item, isHost) : join(item.id)} style={[styles.join, (isHost || isJoined) && styles.actionSecondary, disabled && styles.joinDisabled]}>
                  <Text style={styles.joinText}>{pendingId === item.id ? '…' : isHost ? 'Annuler' : isRemoved ? 'Retiré' : isJoined ? 'Quitter' : item.status === 'full' ? 'Complet' : item.status === 'started' ? 'En cours' : 'Rejoindre'}</Text>
                </Pressable>
              </View>
              {isHost ? (
                <Pressable disabled={pendingId !== null} onPress={() => setManagingId(item.id)} style={styles.editButton}>
                  <Text style={styles.editButtonText}>Gérer les participants</Text>
                </Pressable>
              ) : null}
              {isRemoved ? <Text style={styles.description}>L’organisateur t’a retiré de ce Moment.</Text> : null}
              {isHost && (item.status === 'open' || item.status === 'full') && new Date(item.starts_at).getTime() > Date.now() ? (
                <Pressable disabled={pendingId !== null} onPress={() => startEditing(item)} style={styles.editButton}>
                  <Text style={styles.editButtonText}>Modifier le Moment</Text>
                </Pressable>
              ) : null}
              {currentUserId && !isHost ? (
                <Pressable onPress={() => safetyMenu(item)} style={styles.editButton}>
                  <Text style={styles.editButtonText}>Signaler / bloquer</Text>
                </Pressable>
              ) : null}
            </View>
          );
        }}
      />
      {managedMoment ? (
        <ParticipantsModal momentId={managedMoment.id} title={managedMoment.title}
          capacity={managedMoment.max_participants} count={managedMoment.participant_count}
          canRemove={['open', 'full', 'started'].includes(managedMoment.status) && new Date(managedMoment.ends_at).getTime() > Date.now()}
          onClose={() => setManagingId(null)} onChanged={load} />
      ) : null}
      <Modal visible={editing !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!pendingId) setEditing(null); }}>
        <ScrollView style={styles.editor} contentContainerStyle={styles.editorContent} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>Modifier le Moment</Text>
          <Text style={styles.editorLabel}>Titre</Text>
          <TextInput value={editTitle} onChangeText={setEditTitle} maxLength={70} style={styles.editorInput} />
          <Text style={styles.editorLabel}>Description</Text>
          <TextInput value={editDescription} onChangeText={setEditDescription} maxLength={300} multiline style={[styles.editorInput, styles.editorDescription]} />
          <Text style={styles.editorLabel}>Catégorie</Text>
          <View style={styles.editorCategories}>
            {CATEGORIES.filter((label) => label !== 'Tous').map((label) => (
              <Pressable key={label} onPress={() => setEditCategory(CATEGORY_VALUES[label])} style={[styles.filter, editCategory === CATEGORY_VALUES[label] && styles.filterActive]}>
                <Text style={[styles.filterText, editCategory === CATEGORY_VALUES[label] && styles.filterTextActive]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.editorLabel}>Nombre maximum d’invités (hors organisateur)</Text>
          <TextInput value={editCapacity} onChangeText={setEditCapacity} keyboardType="number-pad" maxLength={2} style={styles.editorInput} />
          <Pressable disabled={pendingId !== null} onPress={saveEdit} style={[styles.join, styles.editorSave, pendingId !== null && styles.joinDisabled]}>
            <Text style={styles.joinText}>{pendingId !== null ? 'Enregistrement…' : 'Enregistrer'}</Text>
          </Pressable>
          <Pressable disabled={pendingId !== null} onPress={() => setEditing(null)} style={styles.editButton}>
            <Text style={styles.editButtonText}>Retour</Text>
          </Pressable>
        </ScrollView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F7F5' },
  list: { paddingBottom: 32 },
  loader: { position: 'absolute', top: 12, alignSelf: 'center', zIndex: 3 },
  hero: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 12 },
  kicker: { fontSize: 12, fontWeight: '800', letterSpacing: 2, color: '#777' },
  title: { fontSize: 31, lineHeight: 36, fontWeight: '800', marginTop: 6, color: '#111' },
  subtitle: { color: '#666', fontSize: 15, lineHeight: 21, marginTop: 8, maxWidth: 340 },
  filters: { paddingHorizontal: 20, gap: 8, paddingVertical: 10 },
  filter: { borderWidth: 1, borderColor: '#DDD', borderRadius: 22, paddingHorizontal: 14, paddingVertical: 9, backgroundColor: '#FFF' },
  filterActive: { backgroundColor: '#111', borderColor: '#111' },
  filterText: { color: '#333', fontWeight: '600' },
  filterTextActive: { color: '#FFF' },
  sectionTitle: { fontSize: 20, fontWeight: '800', paddingHorizontal: 20, marginTop: 8, marginBottom: 10 },
  card: { marginHorizontal: 20, backgroundColor: '#FFF', borderRadius: 20, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: '#ECECE8' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  category: { fontSize: 13, fontWeight: '700', color: '#666', textTransform: 'capitalize' },
  status: { fontSize: 12, fontWeight: '700', color: '#3C6E47' },
  cardTitle: { fontSize: 20, fontWeight: '800', color: '#111', marginTop: 10 },
  description: { color: '#666', marginTop: 6, lineHeight: 19 },
  date: { marginTop: 12, fontWeight: '700', color: '#222', textTransform: 'capitalize' },
  cardBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 },
  meta: { color: '#777', fontSize: 12 },
  join: { backgroundColor: '#111', borderRadius: 14, paddingHorizontal: 15, paddingVertical: 10 },
  actionSecondary: { backgroundColor: '#7A4242' },
  joinDisabled: { backgroundColor: '#999' },
  joinText: { color: '#FFF', fontWeight: '800' },
  editButton: { borderWidth: 1, borderColor: '#DDD', borderRadius: 14, padding: 12, marginTop: 12, alignItems: 'center' },
  editButtonText: { color: '#222', fontWeight: '700' },
  editor: { flex: 1, backgroundColor: '#F7F7F5' },
  editorContent: { padding: 22, paddingBottom: 40 },
  editorLabel: { fontWeight: '700', marginTop: 18, marginBottom: 8, color: '#222' },
  editorInput: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DDD', borderRadius: 14, padding: 14, fontSize: 16, color: '#111' },
  editorDescription: { minHeight: 100, textAlignVertical: 'top' },
  editorCategories: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  editorSave: { marginTop: 22, alignItems: 'center' },
  empty: { textAlign: 'center', color: '#777', paddingHorizontal: 40, paddingVertical: 40 },
});
