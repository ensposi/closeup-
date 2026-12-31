import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Location from 'expo-location';
import MapView, { Marker, LatLng } from 'react-native-maps';
import { supabase } from '../lib/supabase';

const PARIS = { latitude: 48.8566, longitude: 2.3522, latitudeDelta: 0.12, longitudeDelta: 0.12 };

type AddressSuggestion = { label: string; latitude: number; longitude: number };

const CATEGORIES = [
  { value: 'coffee', label: '☕ Café' },
  { value: 'aperitif', label: '🍸 Apéro' },
  { value: 'concert', label: '🎵 Concert' },
  { value: 'hike', label: '🥾 Randonnée' },
  { value: 'food', label: '🍽️ Food' },
  { value: 'sport', label: '⚽ Sport' },
];

export default function CreateMomentScreen() {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('coffee');
  const [maxParticipants, setMaxParticipants] = useState('6');
  const [saving, setSaving] = useState(false);
  const [meetingPlace, setMeetingPlace] = useState('');
  const [meetingAddress, setMeetingAddress] = useState('');
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [addressLoading, setAddressLoading] = useState(false);
  const [addressError, setAddressError] = useState('');
  const [searchAddress, setSearchAddress] = useState('');
  const [geocoding, setGeocoding] = useState(false);
  const [venuePoint, setVenuePoint] = useState<LatLng | null>(null);
  const [draftPoint, setDraftPoint] = useState<LatLng | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const mapRef = useRef<MapView>(null);

  useEffect(() => {
    const query = meetingAddress.trim();
    setSuggestions([]);
    setAddressError('');
    if (query.length < 3 || venuePoint || mapOpen) {
      setAddressLoading(false);
      return;
    }
    let active = true;
    const controller = new AbortController();
    setAddressLoading(true);
    const timer = setTimeout(async () => {
      try {
        const url = `https://data.geopf.fr/geocodage/completion/?text=${encodeURIComponent(query)}&terr=METROPOLE&type=StreetAddress&maximumResponses=5`;
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error('Service indisponible');
        const json = await response.json();
        const rows: unknown[] = Array.isArray(json?.results) ? json.results : [];
        const valid = rows.flatMap((row: any): AddressSuggestion[] => {
          if (typeof row?.fulltext !== 'string' || typeof row?.x !== 'number' || typeof row?.y !== 'number') return [];
          if (!Number.isFinite(row.x) || !Number.isFinite(row.y) || Math.abs(row.x) > 180 || Math.abs(row.y) > 90) return [];
          return [{ label: row.fulltext, latitude: row.y, longitude: row.x }];
        });
        if (active) {
          setSuggestions(valid);
          if (!valid.length) setAddressError('Aucune adresse trouvée. Ajoute la ville ou le code postal.');
        }
      } catch {
        if (active) setAddressError('Recherche indisponible. Tu peux choisir un point sur la carte.');
      } finally {
        if (active) setAddressLoading(false);
      }
    }, 350);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [meetingAddress, venuePoint, mapOpen]);

  function selectAddress(suggestion: AddressSuggestion) {
    Keyboard.dismiss();
    setMeetingAddress(suggestion.label.slice(0, 180));
    setVenuePoint({ latitude: suggestion.latitude, longitude: suggestion.longitude });
    setSuggestions([]);
    setAddressError('');
  }

  async function centerMap() {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') return;
      const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      // Only center the map; do not select or upload device coordinates.
      mapRef.current?.animateToRegion({ latitude: coords.latitude, longitude: coords.longitude, latitudeDelta: 0.08, longitudeDelta: 0.08 });
    } catch (error: any) {
      Alert.alert('Localisation indisponible', error?.message ?? 'Tu peux déplacer la carte manuellement.');
    }
  }

  async function authorizeGeocoding() {
    if (Platform.OS === 'android') {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') throw new Error('Autorise la localisation ou choisis le point manuellement.');
    }
  }

  async function findAddress() {
    if (!searchAddress.trim() || geocoding) return;
    Keyboard.dismiss();
    setGeocoding(true);
    try {
      await authorizeGeocoding();
      const results = await Location.geocodeAsync(searchAddress.trim());
      const result = results[0];
      if (!result) throw new Error('Adresse introuvable. Ajoute la ville et le code postal.');
      const point = { latitude: result.latitude, longitude: result.longitude };
      setDraftPoint(point);
      mapRef.current?.animateToRegion({ ...point, latitudeDelta: 0.015, longitudeDelta: 0.015 });
    } catch (error: any) {
      Alert.alert('Recherche impossible', error?.message ?? 'Choisis le point sur la carte.');
    } finally {
      setGeocoding(false);
    }
  }

  async function confirmVenue() {
    if (!draftPoint || geocoding) return;
    const point = draftPoint;
    setGeocoding(true);
    try {
      await authorizeGeocoding();
      const [address] = await Location.reverseGeocodeAsync(point);
      const street = [address?.streetNumber, address?.street].filter(Boolean).join(' ');
      const city = [address?.postalCode, address?.city ?? address?.district].filter(Boolean).join(' ');
      setMeetingAddress([street, city].filter(Boolean).join(', ').slice(0, 180));
    } catch {
      // A confirmed pin remains usable; the address can be entered manually.
      setMeetingAddress('');
    } finally {
      setVenuePoint(point);
      setMapOpen(false);
      setGeocoding(false);
    }
  }

  async function createMoment() {
    if (!title.trim() || meetingPlace.trim().length < 3 || !venuePoint) return;
    setSaving(true);
    try {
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
        meeting_address: meetingAddress.trim() || null,
        latitude: venuePoint.latitude,
        longitude: venuePoint.longitude,
        location: `POINT(${venuePoint.longitude} ${venuePoint.latitude})`,
        status: 'open',
      });
      if (error) throw error;
      setTitle(''); setDescription(''); setMeetingPlace(''); setMeetingAddress(''); setSearchAddress(''); setVenuePoint(null);
      Alert.alert('Moment publié', 'Il est maintenant visible autour de toi.');
    } catch (error: any) {
      Alert.alert('Impossible de publier', error?.message ?? 'Une erreur est survenue.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.kicker}>NOUVEAU</Text>
      <Text style={styles.title}>Crée un Moment</Text>
      <Text style={styles.subtitle}>Propose quelque chose de simple. Les bonnes rencontres viennent souvent d'un plan précis.</Text>

      <Text style={styles.label}>Titre</Text>
      <TextInput placeholder="Ex. Café au Marais à 18h" value={title} onChangeText={setTitle} style={styles.input} maxLength={70} />

      <Text style={styles.label}>Catégorie</Text>
      <View style={styles.chips}>
        {CATEGORIES.map((item) => (
          <Pressable key={item.value} onPress={() => setCategory(item.value)} style={[styles.chip, category === item.value && styles.chipActive]}>
            <Text style={[styles.chipText, category === item.value && styles.chipTextActive]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>Description</Text>
      <TextInput placeholder="Ambiance, lieu, ce que tu veux faire…" value={description} onChangeText={setDescription} style={[styles.input, styles.textarea]} multiline maxLength={300} />

      <Text style={styles.label}>Nombre maximum</Text>
      <TextInput value={maxParticipants} onChangeText={setMaxParticipants} keyboardType="number-pad" style={styles.input} maxLength={2} />

      <Text style={styles.label}>Lieu public de rendez-vous</Text>
      <TextInput value={meetingPlace} onChangeText={setMeetingPlace} placeholder="Nom du café, parc, musée…" maxLength={100} style={styles.input} />
      <Text style={styles.label}>Adresse du rendez-vous</Text>
      <TextInput value={meetingAddress} onChangeText={(value) => { setMeetingAddress(value); setVenuePoint(null); }} placeholder="Commence à saisir une rue ou une adresse" maxLength={180} style={styles.input} autoCorrect={false} editable={!saving} />
      {addressLoading ? <ActivityIndicator style={styles.addressLoader} /> : null}
      {suggestions.length > 0 ? (
        <View style={styles.suggestions}>
          {suggestions.map((suggestion, index) => (
            <Pressable key={`${suggestion.latitude}-${suggestion.longitude}-${index}`} style={styles.suggestion} onPress={() => selectAddress(suggestion)}>
              <Text style={styles.suggestionText}>📍 {suggestion.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {addressError ? <Text style={styles.infoText}>{addressError}</Text> : null}
      {venuePoint ? <Text style={styles.infoTitle}>✓ Lieu sélectionné</Text> : null}
      <Text style={styles.addressSource}>Suggestions d’adresses : IGN / Géoplateforme</Text>
      <Pressable style={styles.info} onPress={() => { Keyboard.dismiss(); setDraftPoint(venuePoint); setSearchAddress(meetingAddress); setMapOpen(true); }}>
        <Text style={styles.infoTitle}>{venuePoint ? 'Vérifier sur la carte (facultatif)' : 'Choisir sur la carte à la place'}</Text>
        <Text style={styles.infoText}>Choisis un lieu public, jamais ton domicile. Seul le lieu choisi sera publié.</Text>
      </Pressable>
      <Modal visible={mapOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!geocoding) setMapOpen(false); }}>
        <View style={styles.mapSheet}>
          <View style={styles.mapControls}>
            <Text style={styles.infoTitle}>Choisir le rendez-vous</Text>
            <Text style={styles.infoText}>Recherche une rue et une ville, puis vérifie le point sur la carte.</Text>
            <TextInput value={searchAddress} onChangeText={setSearchAddress} placeholder="Rue, code postal, ville" style={styles.input} returnKeyType="search" onSubmitEditing={findAddress} editable={!geocoding} />
            <Pressable disabled={geocoding || !searchAddress.trim()} onPress={findAddress} style={[styles.mapAction, (geocoding || !searchAddress.trim()) && styles.disabled]}>
              <Text style={styles.infoTitle}>{geocoding ? 'Recherche…' : 'Rechercher l’adresse'}</Text>
            </Pressable>
            <Pressable disabled={geocoding} onPress={centerMap} style={styles.mapAction}><Text style={styles.infoTitle}>Centrer sur ma zone</Text></Pressable>
          </View>
          <MapView ref={mapRef} style={styles.map} initialRegion={draftPoint ? { ...draftPoint, latitudeDelta: 0.06, longitudeDelta: 0.06 } : PARIS} onPress={(event) => { if (!geocoding) setDraftPoint(event.nativeEvent.coordinate); }}>
            {draftPoint ? <Marker coordinate={draftPoint} title="Lieu choisi" /> : null}
          </MapView>
          <View style={styles.mapControls}>
            <Pressable disabled={!draftPoint || geocoding} onPress={confirmVenue} style={[styles.publish, (!draftPoint || geocoding) && styles.disabled]}>
              <Text style={styles.publishText}>Confirmer le lieu</Text>
            </Pressable>
            <Pressable disabled={geocoding} onPress={() => setMapOpen(false)} style={styles.mapAction}><Text style={styles.infoTitle}>Retour</Text></Pressable>
          </View>
        </View>
      </Modal>

      <Pressable disabled={saving || !title.trim() || meetingPlace.trim().length < 3 || !venuePoint} onPress={createMoment} style={[styles.publish, (saving || !title.trim() || meetingPlace.trim().length < 3 || !venuePoint) && styles.disabled]}>
        {saving ? <ActivityIndicator color="#FFF" /> : <Text style={styles.publishText}>Publier le Moment</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F7F5' },
  content: { padding: 20, paddingBottom: 40 },
  kicker: { fontSize: 12, letterSpacing: 2, fontWeight: '800', color: '#777' },
  title: { fontSize: 32, fontWeight: '800', color: '#111', marginTop: 5 },
  subtitle: { color: '#666', lineHeight: 20, marginTop: 8, marginBottom: 25 },
  label: { fontSize: 14, fontWeight: '800', color: '#222', marginBottom: 8, marginTop: 15 },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E2DE', borderRadius: 15, padding: 14, fontSize: 16 },
  textarea: { minHeight: 110, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DDD', borderRadius: 20, paddingHorizontal: 13, paddingVertical: 10 },
  chipActive: { backgroundColor: '#111', borderColor: '#111' },
  chipText: { color: '#333', fontWeight: '600' },
  chipTextActive: { color: '#FFF' },
  info: { backgroundColor: '#ECECE7', borderRadius: 15, padding: 14, marginTop: 18 },
  infoTitle: { fontWeight: '800' },
  infoText: { color: '#666', lineHeight: 18, marginTop: 4 },
  addressLoader: { marginVertical: 10 },
  suggestions: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DDD', borderRadius: 12, marginTop: 6, overflow: 'hidden' },
  suggestion: { padding: 14, borderBottomWidth: 1, borderBottomColor: '#EEE' },
  suggestionText: { color: '#222', fontSize: 15 },
  addressSource: { color: '#777', fontSize: 11, marginTop: 5 },
  mapSheet: { flex: 1, backgroundColor: '#F7F7F5' },
  map: { flex: 1 },
  mapControls: { padding: 16 },
  mapAction: { padding: 12, marginTop: 8, alignItems: 'center', borderWidth: 1, borderColor: '#DDD', borderRadius: 12 },
  publish: { backgroundColor: '#111', borderRadius: 16, alignItems: 'center', padding: 16, marginTop: 22 },
  disabled: { opacity: 0.45 },
  publishText: { color: '#FFF', fontWeight: '800', fontSize: 16 },
});
