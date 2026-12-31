import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';

type Participant = { user_id: string; display_name: string; joined_at: string };
type Props = {
  momentId: string; title: string; capacity: number; count: number;
  canRemove: boolean; onClose: () => void; onChanged: () => Promise<void>;
};

export default function ParticipantsModal({ momentId, title, capacity, count, canRemove, onClose, onChanged }: Props) {
  const [rows, setRows] = useState<Participant[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState('');
  const [removingId, setRemovingId] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const { data, error } = await supabase.rpc('list_moment_participants', { p_moment_id: momentId });
      if (id !== request.current) return;
      if (error) throw error;
      setRows((data as Participant[]) ?? []);
      setErrorText('');
    } catch (error: any) {
      if (id === request.current) { setRows([]); setErrorText(error?.message ?? 'Liste indisponible.'); }
    } finally { if (id === request.current) setLoading(false); }
  }, [momentId]);

  useEffect(() => {
    setLoading(true);
    void load();
    const channel = supabase.channel(`participants:${momentId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'moments', filter: `id=eq.${momentId}` }, () => { void load(); })
      .subscribe((status) => { if (status === 'SUBSCRIBED') void load(); });
    return () => { ++request.current; void supabase.removeChannel(channel); };
  }, [momentId, load]);

  // Also reload when the parent count changes (including pull-to-refresh).
  useEffect(() => { void load(); }, [count, load]);

  async function remove(participant: Participant) {
    if (removingId || !canRemove) return;
    setRemovingId(participant.user_id);
    try {
      const { error } = await supabase.rpc('remove_moment_participant', { p_moment_id: momentId, p_user_id: participant.user_id });
      if (error) throw error;
      setRows((old) => old.filter((row) => row.user_id !== participant.user_id));
      await Promise.all([load(), onChanged()]);
      Alert.alert('Participant retiré', 'Sa place est libérée et il ne peut plus rejoindre ce Moment.');
    } catch (error: any) {
      Alert.alert('Retrait impossible', error?.message ?? 'Réessaie plus tard.');
      await load();
    } finally { setRemovingId(null); }
  }

  function confirm(participant: Participant) {
    Alert.alert('Retirer ce participant ?', `${participant.display_name} sera retiré du Moment et de sa conversation. Il ne pourra pas rejoindre à nouveau ce Moment.`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Retirer', style: 'destructive', onPress: () => { void remove(participant); } },
    ]);
  }

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!removingId) onClose(); }}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable disabled={!!removingId} onPress={onClose} style={styles.close}><Text style={styles.closeText}>Fermer</Text></Pressable>
          <Text style={styles.title}>Participants</Text>
          <Text style={styles.subtitle}>{title}</Text>
          <Text style={styles.capacity}>{count ?? '—'}/{capacity} invités inscrits · organisateur non compté</Text>
        </View>
        {loading ? <ActivityIndicator style={styles.loader} /> : null}
        {errorText ? <View style={styles.error}><Text style={styles.empty}>{errorText}</Text><Pressable onPress={() => { setLoading(true); void load(); }}><Text style={styles.closeText}>Réessayer</Text></Pressable></View> : null}
        {!errorText ? <FlatList
          data={rows}
          keyExtractor={(row) => row.user_id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { setLoading(true); void load(); }} />}
          ListEmptyComponent={!loading ? <Text style={styles.empty}>Aucun invité inscrit pour le moment.</Text> : undefined}
          renderItem={({ item }) => <View style={styles.row}>
            <View style={styles.avatar}><Text style={styles.avatarText}>{item.display_name.slice(0, 1).toUpperCase()}</Text></View>
            <Text style={styles.name} numberOfLines={2}>{item.display_name}</Text>
            {canRemove ? <Pressable disabled={!!removingId} onPress={() => confirm(item)} style={[styles.remove, removingId && styles.disabled]} accessibilityLabel={`Retirer ${item.display_name}`}>
              {removingId === item.user_id ? <ActivityIndicator color="#A44040" /> : <Text style={styles.removeText}>Retirer</Text>}
            </Pressable> : null}
          </View>}
        /> : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F7F5' },
  header: { padding: 20, borderBottomWidth: 1, borderBottomColor: '#E4E4E0' },
  close: { alignSelf: 'flex-end', paddingVertical: 8, paddingLeft: 12 },
  closeText: { color: '#222', fontWeight: '700', fontSize: 15 },
  title: { fontSize: 28, fontWeight: '800', color: '#111' },
  subtitle: { fontSize: 16, color: '#555', marginTop: 6 },
  capacity: { color: '#3C6E47', fontWeight: '700', marginTop: 12 },
  loader: { margin: 15 },
  list: { padding: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#DDD' },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFF', fontWeight: '800', fontSize: 17 },
  name: { flex: 1, fontSize: 16, fontWeight: '700', color: '#222' },
  remove: { borderWidth: 1, borderColor: '#D9A6A6', padding: 10, borderRadius: 12 },
  removeText: { color: '#A44040', fontWeight: '700' },
  disabled: { opacity: 0.4 },
  empty: { color: '#777', textAlign: 'center', paddingVertical: 30 },
  error: { alignItems: 'center', padding: 20 },
});
