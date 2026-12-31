import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { useAppStore } from '../store/useAppStore';

type BlockedUser = { user_id: string; display_name: string };
type Mode = 'local' | 'traveler';

export default function ProfileScreen() {
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [mode, setMode] = useState<Mode>('local');
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [blockError, setBlockError] = useState('');
  const [blocksLoading, setBlocksLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const setSession = useAppStore((s) => s.setSession);

  const load = useCallback(async () => {
    setLoading(true);
    setReady(false);
    setLoadError('');
    try {
      const { data, error } = await supabase.rpc('get_my_profile');
      if (error) throw error;
      if (!data) throw new Error('Profil introuvable.');
      setName(data.display_name ?? '');
      setBio(data.bio ?? '');
      setMode(data.mode === 'traveler' ? 'traveler' : 'local');
      setReady(true);
    } catch (error: any) {
      setLoadError(error?.message ?? 'Impossible de charger le profil.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBlocks = useCallback(async () => {
    setBlocksLoading(true);
    setBlockError('');
    const { data, error } = await supabase.rpc('list_my_blocks');
    setBlocked(error ? [] : (data as BlockedUser[]) ?? []);
    if (error) setBlockError(error.message);
    setBlocksLoading(false);
  }, []);

  useFocusEffect(useCallback(() => { void load(); void loadBlocks(); }, [load, loadBlocks]));

  function unblock(user: BlockedUser) {
    Alert.alert('Débloquer cet utilisateur ?', user.display_name, [
      { text: 'Retour', style: 'cancel' },
      { text: 'Débloquer', onPress: async () => {
        const { error } = await supabase.rpc('unblock_user', { p_user_id: user.user_id });
        if (error) { Alert.alert('Déblocage impossible', error.message); return; }
        await loadBlocks();
      } },
    ]);
  }

  async function save() {
    if (!name.trim() || saving || !ready) return;
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('update_my_profile', {
        p_display_name: name.trim(), p_bio: bio.trim(), p_mode: mode,
      });
      if (error) throw error;
      setName(data?.display_name ?? name.trim());
      setBio(data?.bio ?? '');
      setMode(data?.mode === 'traveler' ? 'traveler' : 'local');
      Alert.alert('Profil enregistré');
    } catch (error: any) {
      Alert.alert('Impossible de modifier le profil', error?.message ?? 'Une erreur est survenue.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteAccount() {
    if (deleting || !deletePassword) return;
    setDeleting(true);
    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user?.email) throw new Error('Reconnecte-toi avant de supprimer ton compte.');
      const { data, error: loginError } = await supabase.auth.signInWithPassword({ email: user.email, password: deletePassword });
      if (loginError || data.user?.id !== user.id) throw new Error('Mot de passe incorrect ou session invalide.');
      const { error } = await supabase.rpc('delete_my_account');
      if (error) throw error;
      setDeletePassword('');
      try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* Account has already been deleted. */ }
      setSession(null);
      Alert.alert('Compte supprimé', 'Ton compte a été définitivement supprimé.');
    } catch (error: any) {
      Alert.alert('Action impossible', error?.message ?? 'Une erreur est survenue.');
    } finally { setDeleting(false); }
  }

  function confirmDelete() {
    Alert.alert('Suppression définitive', 'Ton compte, ton profil, tes Moments et tes messages seront supprimés. Les signalements de sécurité peuvent être conservés. Cette action est irréversible.', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Supprimer mon compte', style: 'destructive', onPress: () => { void deleteAccount(); } },
    ]);
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) Alert.alert('Déconnexion impossible', error.message);
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Mon profil</Text>
      {loading ? <ActivityIndicator style={styles.loader} /> : ready ? (
        <>
          <Text style={styles.label}>Prénom ou pseudo</Text>
          <TextInput value={name} onChangeText={setName} placeholder="Ton prénom ou pseudo" maxLength={30} editable={!saving} style={styles.input} />
          <Text style={styles.label}>Bio</Text>
          <TextInput value={bio} onChangeText={setBio} placeholder="Présente-toi en quelques mots" maxLength={300} multiline editable={!saving} style={[styles.input, styles.bio]} />
          <Text style={styles.label}>Mode</Text>
          <View style={styles.modes}>
            {(['local', 'traveler'] as Mode[]).map((value) => (
              <Pressable key={value} disabled={saving} onPress={() => setMode(value)} style={[styles.mode, mode === value && styles.modeActive]}>
                <Text style={[styles.modeText, mode === value && styles.modeTextActive]}>{value === 'local' ? 'Local' : 'Voyageur'}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable disabled={saving || !name.trim()} onPress={save} style={[styles.button, (saving || !name.trim()) && styles.disabled]}>
            {saving ? <ActivityIndicator color="#FFF" /> : <Text style={styles.buttonText}>Enregistrer mon profil</Text>}
          </Pressable>
        </>
      ) : (
        <>
          <Text style={styles.error}>{loadError}</Text>
          <Pressable onPress={load} style={styles.button}><Text style={styles.buttonText}>Réessayer</Text></Pressable>
        </>
      )}
      <Text style={styles.label}>Utilisateurs bloqués</Text>
      {blocksLoading ? <ActivityIndicator /> : blockError ? (
        <Pressable onPress={loadBlocks}><Text style={styles.error}>Chargement impossible — Réessayer</Text></Pressable>
      ) : blocked.length === 0 ? <Text style={styles.blockEmpty}>Aucun utilisateur bloqué</Text> : blocked.map((user) => (
        <View key={user.user_id} style={styles.blockRow}>
          <Text style={styles.blockName}>{user.display_name}</Text>
          <Pressable onPress={() => unblock(user)}><Text style={styles.unblock}>Débloquer</Text></Pressable>
        </View>
      ))}
      <Pressable disabled={saving || deleting} onPress={signOut} style={styles.signOut}>
        <Text style={styles.signOutText}>Se déconnecter</Text>
      </Pressable>
      <Text style={styles.label}>Compte</Text>
      {deleteOpen ? (
        <>
          <Text style={styles.error}>Confirme ton mot de passe pour supprimer définitivement ton compte.</Text>
          <TextInput value={deletePassword} onChangeText={setDeletePassword} editable={!deleting} placeholder="Mot de passe actuel" secureTextEntry autoCapitalize="none" style={[styles.input, { marginTop: 12 }]} />
          <Pressable disabled={deleting || !deletePassword} onPress={confirmDelete} style={[styles.signOut, (deleting || !deletePassword) && styles.disabled]}>
            {deleting ? <ActivityIndicator /> : <Text style={styles.signOutText}>Confirmer la suppression</Text>}
          </Pressable>
          <Pressable disabled={deleting} onPress={() => { setDeleteOpen(false); setDeletePassword(''); }} style={styles.signOut}>
            <Text>Annuler</Text>
          </Pressable>
        </>
      ) : (
        <Pressable disabled={saving} onPress={() => setDeleteOpen(true)} style={styles.signOut}>
          <Text style={styles.signOutText}>Supprimer mon compte</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F7F5' },
  content: { padding: 20, paddingTop: 24, paddingBottom: 40 },
  title: { fontSize: 30, fontWeight: '800', color: '#111', marginBottom: 12 },
  loader: { marginVertical: 28 },
  label: { fontSize: 14, fontWeight: '700', color: '#222', marginTop: 18, marginBottom: 8 },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DDD', borderRadius: 14, padding: 14, fontSize: 16, color: '#111' },
  bio: { minHeight: 100, textAlignVertical: 'top' },
  modes: { flexDirection: 'row', gap: 8 },
  mode: { flex: 1, alignItems: 'center', borderWidth: 1, borderColor: '#DDD', borderRadius: 14, padding: 14, backgroundColor: '#FFF' },
  modeActive: { backgroundColor: '#111', borderColor: '#111' },
  modeText: { color: '#222', fontWeight: '700' },
  modeTextActive: { color: '#FFF' },
  button: { backgroundColor: '#111', borderRadius: 14, alignItems: 'center', padding: 15, marginTop: 22 },
  buttonText: { color: '#FFF', fontWeight: '800' },
  disabled: { opacity: 0.4 },
  error: { marginTop: 18, color: '#7A4242' },
  blockEmpty: { color: '#777' },
  blockRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#DDD' },
  blockName: { flex: 1, color: '#222', marginRight: 12 },
  unblock: { color: '#7A4242', fontWeight: '700', paddingVertical: 8 },
  signOut: { marginTop: 20, alignItems: 'center', padding: 15, borderRadius: 14, borderWidth: 1, borderColor: '#DDD' },
  signOutText: { color: '#7A4242', fontWeight: '700' },
});
