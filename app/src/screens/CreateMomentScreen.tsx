import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Location from 'expo-location';
import { supabase } from '../lib/supabase';

type Address = { label: string; latitude: number; longitude: number };

const CATEGORIES = [
  { value: 'coffee', label: '☕ Café' },
  { value: 'aperitif', label: '🍸 Apéro' },
  { value: 'concert', label: '🎵 Concert' },
  { value: 'hike', label: '🥾 Randonnée' },
  { value: 'food', label: '🍽️ Food' },
  { value: 'sport', label: '⚽ Sport' },
];

async function searchAddresses(query: string, signal?: AbortSignal): Promise<Address[]> {
  const response = await fetch(
    `https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(query)}&index=address&limit=5`,
    { signal },
  );
  if (!response.ok) throw new Error('Recherche d’adresse indisponible');
  const data = await response.json();
  const features: unknown[] = Array.isArray(data?.features) ? data.features : [];
  return features.flatMap((feature: any): Address[] => {
    const [longitude, latitude] = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [];
    const label = feature?.properties?.label;
    if (typeof label !== 'string' || feature?.properties?.type === 'municipality') return [];
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return [];
    return [{ label, latitude, longitude }];
  });
}

async function resolveWithDevice(query: string): Promise<Address[]> {
  if (Platform.OS === 'android') {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') throw new Error('La recherche d’adresse est temporairement indisponible.');
  }
  const results = await Location.geocodeAsync(query);
  const addresses: Address[] = [];
  for (const point of results.slice(0, 3)) {
    if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) continue;
    try {
      const [address] = await Location.reverseGeocodeAsync(point);
      const street = [address?.streetNumber, address?.street].filter(Boolean).join(' ');
      const city = [address?.postalCode, address?.city ?? address?.district].filter(Boolean).join(' ');
      if (!street) continue;
      addresses.push({ label: [street, city].filter(Boolean).join(', '), latitude: point.latitude, longitude: point.longitude });
    } catch { /* An unresolved result is not proposed. */ }
  }
  return addresses;
}

export default function CreateMomentScreen() {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('coffee');
  const [maxParticipants, setMaxParticipants] = useState('6');
  const [meetingPlace, setMeetingPlace] = useState('');
  const [addressQuery, setAddressQuery] = useState('');
  const [selectedAddress, setSelectedAddress] = useState<Address | null>(null);
  const [suggestions, setSuggestions] = useState<Address[]>([]);
  const [searching, setSearching] = useState(false);
  const [addressError, setAddressError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const query = addressQuery.trim();
    if (selectedAddress) {
      setSearching(false);
      return;
    }
    setSuggestions([]);
    setAddressError('');
    if (query.length < 3) {
      setSearching(false);
      return;
    }
    let active = true;
    const controller = new AbortController();
    setSearching(true);
    let requestTimeout: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(async () => {
      requestTimeout = setTimeout(() => controller.abort(), 6000);
      try {
        const list = await searchAddresses(query, controller.signal);
        if (active) {
          setSuggestions(list);
          if (!list.length) setAddressError('Ajoute un numéro, une rue et une ville.');
        }
      } catch {
        if (active) setAddressError('Suggestions indisponibles. Saisis l’adresse complète puis publie.');
      } finally {
        if (requestTimeout) clearTimeout(requestTimeout);
        if (active) setSearching(false);
      }
    }, 350);
    return () => { active = false; clearTimeout(timer); if (requestTimeout) clearTimeout(requestTimeout); controller.abort(); };
  }, [addressQuery, selectedAddress]);

  function selectAddress(address: Address) {
    Keyboard.dismiss();
    setSelectedAddress(address);
    setAddressQuery(address.label.slice(0, 180));
    setSuggestions([]);
    setAddressError('');
  }

  async function createMoment() {
    if (!title.trim() || meetingPlace.trim().length < 3 || addressQuery.trim().length < 5 || saving || searching) return;
    Keyboard.dismiss();
    setSaving(true);
    try {
      let address = selectedAddress;
      if (!address) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        let matches: Address[] = [];
        try {
          matches = await searchAddresses(addressQuery.trim(), controller.signal);
        } catch { /* Try the device geocoder below. */ }
        finally { clearTimeout(timer); }
        if (!matches.length) matches = await resolveWithDevice(addressQuery.trim());
        if (!matches.length) throw new Error('Adresse introuvable. Vérifie le numéro, la rue et la ville.');
        if (matches.length > 1) {
          setSuggestions(matches);
          Alert.alert('Choisis ton adresse', 'Sélectionne le bon résultat dans la liste avant de publier.');
          return;
        }
        address = matches[0];
      }
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Session expirée.');
      const starts = new Date(Date.now() + 60 * 60 * 1000);
      const ends = new Date(Date.now() + 3 * 60 * 60 * 1000);
      const { error } = await supabase.from('moments').insert({
        creator_id: user.id,
        title: title.trim(),
        description: description.trim() || null,
        category,
        starts_at: starts.toISOString(),
        ends_at: ends.toISOString(),
        max_participants: Math.min(20, Math.max(2, Number(maxParticipants) || 6)),
        meeting_place: meetingPlace.trim(),
        meeting_address: address.label.slice(0, 180),
        latitude: address.latitude,
        longitude: address.longitude,
        location: `POINT(${address.longitude} ${address.latitude})`,
        status: 'open',
      });
      if (error) throw error;
      setTitle(''); setDescription(''); setMeetingPlace(''); setAddressQuery(''); setSelectedAddress(null); setSuggestions([]);
      Alert.alert('Moment publié', 'Il est maintenant visible sur la carte.');
    } catch (error: any) {
      Alert.alert('Impossible de publier', error?.message ?? 'Une erreur est survenue.');
    } finally {
      setSaving(false);
    }
  }

  const disabled = saving || searching || !title.trim() || meetingPlace.trim().length < 3 || addressQuery.trim().length < 5;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.kicker}>NOUVEAU</Text>
      <Text style={styles.title}>Crée un Moment</Text>
      <Text style={styles.subtitle}>Propose quelque chose de simple. Les bonnes rencontres viennent souvent d'un plan précis.</Text>

      <Text style={styles.label}>Titre</Text>
      <TextInput placeholder="Ex. Café au Marais à 18h" value={title} onChangeText={setTitle} style={styles.input} maxLength={70} editable={!saving} />

      <Text style={styles.label}>Catégorie</Text>
      <View style={styles.chips}>
        {CATEGORIES.map((item) => (
          <Pressable key={item.value} disabled={saving} onPress={() => setCategory(item.value)} style={[styles.chip, category === item.value && styles.chipActive]}>
            <Text style={[styles.chipText, category === item.value && styles.chipTextActive]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>Description</Text>
      <TextInput placeholder="Ambiance, lieu, ce que tu veux faire…" value={description} onChangeText={setDescription} style={[styles.input, styles.textarea]} multiline maxLength={300} editable={!saving} />

      <Text style={styles.label}>Nombre maximum</Text>
      <TextInput value={maxParticipants} onChangeText={setMaxParticipants} keyboardType="number-pad" style={styles.input} maxLength={2} editable={!saving} />

      <Text style={styles.label}>Lieu public de rendez-vous</Text>
      <TextInput value={meetingPlace} onChangeText={setMeetingPlace} placeholder="Nom du café, parc, musée…" maxLength={100} style={styles.input} editable={!saving} />

      <Text style={styles.label}>Adresse du rendez-vous</Text>
      <TextInput value={addressQuery} onChangeText={(value) => { setAddressQuery(value); setSelectedAddress(null); }} placeholder="Numéro, rue, ville" maxLength={180} style={styles.input} autoCorrect={false} editable={!saving} />
      {searching ? <ActivityIndicator style={styles.addressLoader} /> : null}
      {!selectedAddress && suggestions.length > 0 ? (
        <View style={styles.suggestions}>
          {suggestions.map((address, index) => (
            <Pressable key={`${address.latitude}-${address.longitude}-${index}`} disabled={saving} style={styles.suggestion} onPress={() => selectAddress(address)}>
              <Text style={styles.suggestionText}>📍 {address.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {selectedAddress ? <Text style={styles.selected}>✓ Adresse sélectionnée</Text> : null}
      {addressError ? <Text style={styles.infoText}>{addressError}</Text> : null}
      <Text style={styles.infoText}>Choisis un lieu public, jamais ton domicile. L’adresse sera utilisée pour afficher le Moment sur la carte.</Text>
      <Text style={styles.addressSource}>Suggestions : IGN / Géoplateforme</Text>

      <Pressable disabled={disabled} onPress={createMoment} style={[styles.publish, disabled && styles.disabled]}>
        {saving ? <ActivityIndicator color="#FFF" /> : <Text style={styles.publishText}>Publier le Moment</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F7F5' },
  content: { padding: 20, paddingBottom: 40 },
  kicker: { fontSize: 12, fontWeight: '800', letterSpacing: 2, color: '#777' },
  title: { fontSize: 32, fontWeight: '800', color: '#111', marginTop: 5 },
  subtitle: { color: '#666', lineHeight: 20, marginTop: 8, marginBottom: 25 },
  label: { fontSize: 14, fontWeight: '800', color: '#222', marginTop: 15, marginBottom: 8 },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E2DE', borderRadius: 15, padding: 14, fontSize: 16 },
  textarea: { minHeight: 110, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DDD', borderRadius: 20, paddingHorizontal: 13, paddingVertical: 9 },
  chipActive: { backgroundColor: '#111', borderColor: '#111' },
  chipText: { color: '#333', fontWeight: '600' },
  chipTextActive: { color: '#FFF' },
  infoText: { color: '#666', lineHeight: 18, marginTop: 8 },
  addressLoader: { marginVertical: 10 },
  suggestions: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DDD', borderRadius: 12, marginTop: 6, overflow: 'hidden' },
  suggestion: { padding: 14, borderBottomWidth: 1, borderBottomColor: '#EEE' },
  suggestionText: { color: '#222', fontSize: 15 },
  selected: { color: '#3C6E47', fontWeight: '700', marginTop: 8 },
  addressSource: { color: '#777', fontSize: 11, marginTop: 5 },
  publish: { backgroundColor: '#111', borderRadius: 16, alignItems: 'center', padding: 16, marginTop: 22 },
  disabled: { opacity: 0.45 },
  publishText: { color: '#FFF', fontWeight: '800', fontSize: 16 },
});
