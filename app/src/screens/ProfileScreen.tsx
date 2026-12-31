import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';

type Mode = 'local' | 'traveler';

export default function ProfileScreen() {
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [mode, setMode] = useState<Mode>('local');
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');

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

  useFocusEffect(useCallback(() => { void load(); }, [load]));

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
      <Pressable disabled={saving} onPress={signOut} style={styles.signOut}>
        <Text style={styles.signOutText}>Se déconnecter</Text>
      </Pressable>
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
  signOut: { marginTop: 20, alignItems: 'center', padding: 15, borderRadius: 14, borderWidth: 1, borderColor: '#DDD' },
  signOutText: { color: '#7A4242', fontWeight: '700' },
});
