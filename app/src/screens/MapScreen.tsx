import React, { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Region } from 'react-native-maps';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';

type Moment = { id: string; title: string; meeting_place: string | null; meeting_address: string | null; latitude: number; longitude: number };

const PARIS: Region = { latitude: 48.8566, longitude: 2.3522, latitudeDelta: 0.12, longitudeDelta: 0.12 };

export default function MapScreen() {
  const [moments, setMoments] = useState<Moment[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useFocusEffect(useCallback(() => {
    let alive = true;
    let request = 0;
    setMoments([]);
    setLoading(true);
    setFailed(false);
    const load = async () => {
      const id = ++request;
      const { data, error } = await supabase.from('moments').select('id,title,meeting_place,meeting_address,latitude,longitude').eq('status', 'open');
      if (alive && id === request) { setMoments(error ? [] : (data as Moment[]) ?? []); setFailed(Boolean(error)); setLoading(false); }
    };
    load();
    const channel = supabase.channel('map-moments').on('postgres_changes', { event: '*', schema: 'public', table: 'moments' }, load).subscribe();
    return () => { alive = false; supabase.removeChannel(channel); };
  }, []));

  return (
    <View style={styles.container}>
      <MapView style={StyleSheet.absoluteFill} initialRegion={PARIS} showsUserLocation showsMyLocationButton>
        {moments.map((moment) => (
          <Marker key={moment.id} coordinate={{ latitude: moment.latitude, longitude: moment.longitude }} title={moment.title} description={(moment.meeting_place && moment.meeting_address?.startsWith(moment.meeting_place) ? moment.meeting_address : [moment.meeting_place, moment.meeting_address].filter(Boolean).join(' — ')) || 'Adresse non renseignée'} />
        ))}
      </MapView>
      {loading ? <ActivityIndicator style={styles.loading} /> : null}
      {!loading && moments.length === 0 ? <View style={styles.empty}><Text>{failed ? 'Carte indisponible. Reviens sur cet écran pour réessayer.' : 'Aucun Moment ouvert sur la carte.'}</Text></View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  loading: { position: 'absolute', top: 20, alignSelf: 'center' },
  empty: { position: 'absolute', bottom: 30, alignSelf: 'center', backgroundColor: '#FFF', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 11 },
});
