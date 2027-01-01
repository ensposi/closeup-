import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { RouteProp, useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { markLocalReadAt } from '../lib/notificationReads';
import { supabase } from '../lib/supabase';

type Params = { ChatThread: { roomId: string } };
type Message = { id: string; room_id: string; sender_id: string; body: string; created_at: string };

export default function ChatThreadScreen() {
  const { params } = useRoute<RouteProp<Params, 'ChatThread'>>();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [access, setAccess] = useState<'loading' | 'allowed' | 'denied' | 'error'>('loading');
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const listRef = useRef<FlatList>(null);
  const requestId = useRef(0);

  const loadMessages = useCallback(async () => {
    const id = ++requestId.current;
    const { data: membership, error: memberError } = await supabase.from('chat_room_members')
      .select('room_id').eq('room_id', params.roomId).maybeSingle();
    if (requestId.current !== id) return;
    if (memberError || !membership) {
      setAccess(memberError ? 'error' : 'denied');
      setMessages([]);
      if (!memberError) setBody('');
      return;
    }
    const { data, error } = await supabase.from('messages').select('*').eq('room_id', params.roomId).order('created_at', { ascending: true });
    if (requestId.current !== id) return;
    if (error) {
      setMessages([]);
      setAccess('error');
    } else {
      setAccess('allowed');
      setMessages((data as Message[]) ?? []);
    }
  }, [params.roomId]);

  useEffect(() => {
    let alive = true;
    setMessages([]);
    setAccess('loading');
    setUserId(null);
    void supabase.auth.getUser().then(({ data: { user } }) => {
      if (alive) setUserId(user?.id ?? null);
    });
    const channel = supabase.channel(`chat:${params.roomId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `room_id=eq.${params.roomId}` }, () => { void loadMessages(); })
      .subscribe((status) => { if (status === 'SUBSCRIBED' && alive) void loadMessages(); });
    void loadMessages();
    // Membership DELETE events are not guaranteed to reach a removed guest under RLS.
    const timer = setInterval(() => { if (alive) void loadMessages(); }, 10000);
    return () => { alive = false; clearInterval(timer); ++requestId.current; void supabase.removeChannel(channel); };
  }, [params.roomId, loadMessages]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!focused || !appActive || access !== 'allowed' || !userId) return;
    const latest = messages[messages.length - 1];
    if (latest) void markLocalReadAt(userId, params.roomId, latest.created_at);
  }, [access, appActive, focused, messages, params.roomId, userId]);

  async function send() {
    const text = body.trim();
    if (!userId || !text || sending || access !== 'allowed') return;
    setSending(true);
    try {
      const { error } = await supabase.from('messages').insert({ room_id: params.roomId, sender_id: userId, body: text });
      if (error) { Alert.alert('Envoi impossible', error.message); await loadMessages(); return; }
      setBody('');
      await loadMessages();
    } finally { setSending(false); }
  }

  async function reportMessage(message: Message, reason: 'harassment' | 'other') {
    const { error } = await supabase.rpc('report_message', { p_message_id: message.id, p_reason: reason });
    Alert.alert(error ? 'Signalement impossible' : 'Signalement enregistré', error?.message ?? 'Le signalement sera examiné par la modération.');
  }

  function safetyMenu(message: Message) {
    Alert.alert('Sécurité', 'Choisis une action.', [
      { text: 'Signaler', onPress: () => Alert.alert('Pourquoi signaler ce message ?', '', [
        { text: 'Harcèlement ou contenu inapproprié', onPress: () => { void reportMessage(message, 'harassment'); } },
        { text: 'Autre motif', onPress: () => { void reportMessage(message, 'other'); } },
        { text: 'Retour', style: 'cancel' },
      ]) },
      { text: 'Bloquer l’auteur', style: 'destructive', onPress: () => Alert.alert('Bloquer cet utilisateur ?', 'Ses messages et ses Moments seront masqués. Les conversations de groupe communes peuvent rester.', [
        { text: 'Retour', style: 'cancel' },
        { text: 'Bloquer', style: 'destructive', onPress: async () => {
          const { error } = await supabase.rpc('block_user', { p_user_id: message.sender_id });
          if (error) { Alert.alert('Blocage impossible', error.message); return; }
          setMessages((old) => old.filter((m) => m.sender_id !== message.sender_id));
          await loadMessages();
          Alert.alert('Utilisateur bloqué');
        } },
      ]) },
      { text: 'Retour', style: 'cancel' },
    ]);
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <View style={styles.header}><Pressable onPress={() => navigation.goBack()} style={styles.back}><Text style={styles.backText}>‹ Retour</Text></Pressable><Text style={styles.title}>Discussion</Text><Text style={styles.live}>Conversation du Moment</Text></View>
      <FlatList ref={listRef} data={messages} keyExtractor={(item) => item.id} contentContainerStyle={styles.messages} onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })} renderItem={({ item }) => {
        const mine = item.sender_id === userId;
        return <View style={[styles.message, mine ? styles.mine : styles.theirs]}><Text style={mine ? styles.mineText : styles.theirText}>{item.body}</Text>{userId && !mine ? <Pressable onPress={() => safetyMenu(item)} accessibilityLabel="Signaler le message ou bloquer son auteur"><Text style={styles.safety}>Signaler / bloquer</Text></Pressable> : null}</View>;
      }} ListEmptyComponent={<Text style={styles.empty}>{access === 'loading' ? 'Chargement…' : access === 'denied' ? 'Tu n’as plus accès à cette conversation.' : access === 'error' ? 'Conversation indisponible. Réessaie dans un instant.' : 'Commencez la conversation.'}</Text>} />
      {access === 'allowed' ? <View style={styles.composer}>
        <TextInput value={body} onChangeText={setBody} placeholder="Écrire un message…" style={styles.input} multiline maxLength={500} />
        <Pressable onPress={send} disabled={!body.trim() || sending} style={[styles.send, (!body.trim() || sending) && styles.disabled]}>{sending ? <ActivityIndicator color="#FFF" /> : <Text style={styles.sendText}>↑</Text>}</Pressable>
      </View> : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F7F5' },
  header: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: '#E6E6E2', backgroundColor: '#FFF' },
  back: { alignSelf: 'flex-start', paddingBottom: 8 },
  backText: { fontSize: 15, fontWeight: '700', color: '#444' },
  title: { fontSize: 22, fontWeight: '800', color: '#111' },
  live: { fontSize: 12, color: '#777', marginTop: 3 },
  messages: { padding: 16, flexGrow: 1, justifyContent: 'flex-end' },
  message: { maxWidth: '78%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, marginVertical: 4 },
  mine: { alignSelf: 'flex-end', backgroundColor: '#111', borderBottomRightRadius: 5 },
  theirs: { alignSelf: 'flex-start', backgroundColor: '#FFF', borderBottomLeftRadius: 5 },
  mineText: { color: '#FFF', fontSize: 15 },
  theirText: { color: '#111', fontSize: 15 },
  safety: { color: '#666', fontSize: 12, marginTop: 8, paddingVertical: 4 },
  empty: { alignSelf: 'center', color: '#888', marginBottom: 20 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: '#E6E6E2', backgroundColor: '#FFF' },
  input: { flex: 1, maxHeight: 100, backgroundColor: '#F2F2EF', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 11 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.35 },
  sendText: { color: '#FFF', fontSize: 24, fontWeight: '800', marginTop: -3 },
});
