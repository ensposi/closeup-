import React, { useState } from 'react';
import { Alert, ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { emailConfirmationRedirect, recoveryClient, supabase } from '../lib/supabase';

type Mode = 'signup' | 'login' | 'recoveryEmail' | 'recoveryCode' | 'recoveryPassword';

export default function SignUpScreen() {
  const [mode, setMode] = useState<Mode>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const recovering = mode === 'recoveryEmail' || mode === 'recoveryCode' || mode === 'recoveryPassword';

  function changeMode(next: Mode) {
    setPassword('');
    setConfirmation('');
    setCode('');
    setMode(next);
  }

  async function sendCode() {
    if (loading) return;
    if (!email.trim().includes('@')) { Alert.alert('Adresse e-mail requise'); return; }
    setLoading(true);
    try {
      const { error } = await recoveryClient.auth.resetPasswordForEmail(email.trim().toLowerCase());
      if (error) throw error;
      setCode('');
      setMode('recoveryCode');
      Alert.alert('Vérifie tes e-mails', 'Si un compte correspond à cette adresse, un code de récupération sera envoyé.');
    } catch (error: any) {
      Alert.alert('Envoi impossible', error?.message ?? 'Réessaie plus tard.');
    } finally { setLoading(false); }
  }

  async function clearRecoverySession() {
    try { await recoveryClient.auth.signOut({ scope: 'local' }); }
    catch { /* Recovery credentials are only kept in memory. */ }
  }

  async function cancelRecovery() {
    if (loading) return;
    setLoading(true);
    try {
      await clearRecoverySession();
      changeMode('login');
    } finally { setLoading(false); }
  }

  async function verifyCode() {
    if (loading) return;
    if (!/^\d{6,10}$/.test(code.trim())) {
      Alert.alert('Code incorrect', 'Saisis le code numérique reçu par e-mail.');
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await recoveryClient.auth.verifyOtp({
        email: email.trim().toLowerCase(), token: code.trim(), type: 'recovery',
      });
      if (error || !data.session) throw error ?? new Error('Code invalide.');
      setCode('');
      setPassword('');
      setConfirmation('');
      setMode('recoveryPassword');
    } catch (error: any) {
      Alert.alert('Code invalide ou expiré', error?.message ?? 'Vérifie ton code ou demande un nouveau code.');
    } finally { setLoading(false); }
  }

  async function resetPassword() {
    if (loading || mode !== 'recoveryPassword') return;
    if (password.length < 8 || password !== confirmation) {
      Alert.alert('Mot de passe incorrect', 'Saisis deux mots de passe identiques de 8 caractères minimum.');
      return;
    }
    setLoading(true);
    try {
      const { data: { session }, error: sessionError } = await recoveryClient.auth.getSession();
      if (sessionError || !session) {
        await clearRecoverySession();
        changeMode('recoveryEmail');
        Alert.alert('Session expirée', 'Demande un nouveau code pour réinitialiser ton mot de passe.');
        return;
      }
      const { error } = await recoveryClient.auth.updateUser({ password });
      if (error) {
        if (error.status === 401 || error.code === 'session_not_found' || error.code === 'session_expired') {
          await clearRecoverySession();
          changeMode('recoveryEmail');
          Alert.alert('Session expirée', 'Demande un nouveau code pour continuer.');
          return;
        }
        throw error;
      }
      await clearRecoverySession();
      changeMode('login');
      Alert.alert('Mot de passe modifié', 'Connecte-toi avec ton nouveau mot de passe.');
    } catch (error: any) {
      Alert.alert('Réinitialisation impossible', error?.message ?? 'Réessaie ou retourne à la connexion.');
    } finally { setLoading(false); }
  }

  async function submit() {
    if (loading) return;
    if (mode === 'recoveryEmail') { await sendCode(); return; }
    if (mode === 'recoveryCode') { await verifyCode(); return; }
    if (mode === 'recoveryPassword') { await resetPassword(); return; }
    if (!email.trim() || password.length < 8 || (mode === 'signup' && !name.trim())) {
      Alert.alert('Informations manquantes', mode === 'signup' ? 'Ajoute ton prénom, ton email et un mot de passe de 8 caractères minimum.' : 'Ajoute ton email et ton mot de passe.');
      return;
    }
    setLoading(true);
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(), password,
          options: {
            data: { display_name: name.trim() },
            emailRedirectTo: emailConfirmationRedirect,
          },
        });
        if (error) throw error;
        if (!data.user) throw new Error('Impossible de créer le compte.');
        if (!data.session) {
          changeMode('login');
          Alert.alert('Compte créé', 'Ouvre le lien reçu par e-mail pour confirmer ton compte et revenir dans CloseUp.');
        } else Alert.alert('Bienvenue sur CloseUp', 'Ton compte est prêt.');
      }
    } catch (error: any) {
      Alert.alert(mode === 'login' ? 'Connexion impossible' : 'Création impossible', error?.message ?? 'Une erreur est survenue.');
    } finally { setLoading(false); }
  }

  const buttonLabel = mode === 'signup' ? 'Créer mon compte' : mode === 'login' ? 'Se connecter' : mode === 'recoveryEmail' ? 'Recevoir un code' : mode === 'recoveryCode' ? 'Valider le code' : 'Modifier mon mot de passe';
  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <View>
        <Text style={styles.logo}>CloseUp</Text>
        <Text style={styles.tagline}>{mode === 'recoveryPassword' ? 'Nouveau mot de passe' : mode === 'recoveryCode' ? 'Vérifier ton code' : recovering ? 'Réinitialiser le mot de passe' : 'Des plans, pas des likes.'}</Text>
        <Text style={styles.subtitle}>{mode === 'recoveryPassword' ? 'Ton code a été validé. Choisis un nouveau mot de passe.' : mode === 'recoveryCode' ? 'Saisis le code reçu par e-mail.' : recovering ? 'Renseigne ton adresse e-mail pour recevoir un code.' : 'Rencontre des gens près de toi autour de vrais Moments.'}</Text>
      </View>
      <View style={styles.form}>
        {mode === 'signup' ? <TextInput placeholder="Prénom ou pseudo" value={name} onChangeText={setName} editable={!loading} style={styles.input} maxLength={30} /> : null}
        {mode !== 'recoveryCode' && mode !== 'recoveryPassword' ? <TextInput placeholder="Email" value={email} onChangeText={setEmail} editable={!loading} autoCapitalize="none" keyboardType="email-address" style={styles.input} /> : null}
        {mode === 'recoveryCode' ? <Text style={styles.subtitle}>{email.trim().toLowerCase()}</Text> : null}
        {mode === 'recoveryCode' ? <TextInput placeholder="Code de récupération" value={code} onChangeText={setCode} editable={!loading} keyboardType="number-pad" textContentType="oneTimeCode" maxLength={10} style={styles.input} /> : null}
        {(mode === 'signup' || mode === 'login' || mode === 'recoveryPassword') ? <TextInput placeholder={mode === 'recoveryPassword' ? 'Nouveau mot de passe' : 'Mot de passe (8 caractères minimum)'} value={password} onChangeText={setPassword} editable={!loading} autoCapitalize="none" secureTextEntry style={styles.input} /> : null}
        {mode === 'recoveryPassword' ? <TextInput placeholder="Confirmer le mot de passe" value={confirmation} onChangeText={setConfirmation} editable={!loading} autoCapitalize="none" secureTextEntry style={styles.input} /> : null}
        <Pressable disabled={loading} onPress={submit} style={[styles.button, loading && styles.disabled]}>
          {loading ? <ActivityIndicator color="#FFF" /> : <Text style={styles.buttonText}>{buttonLabel}</Text>}
        </Pressable>
        {mode === 'login' ? <Pressable disabled={loading} onPress={() => changeMode('recoveryEmail')} style={styles.switch}><Text style={styles.switchText}>Mot de passe oublié ?</Text></Pressable> : null}
        {mode === 'recoveryCode' ? <Pressable disabled={loading} onPress={sendCode} style={styles.switch}><Text style={styles.switchText}>Renvoyer le code</Text></Pressable> : null}
        <Pressable disabled={loading} onPress={() => { if (recovering) { void cancelRecovery(); } else changeMode(mode === 'login' ? 'signup' : 'login'); }} style={styles.switch}>
          <Text style={styles.switchText}>{recovering ? 'Retour à la connexion' : mode === 'signup' ? 'J’ai déjà un compte → Se connecter' : 'Pas encore de compte → Créer un compte'}</Text>
        </Pressable>
        {!recovering ? <Text style={styles.legal}>En utilisant CloseUp, tu acceptes de respecter les autres membres. Organise uniquement des rendez-vous dans des lieux publics.</Text> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'space-between', padding: 26, paddingTop: 90, paddingBottom: 34, backgroundColor: '#F7F7F5' },
  logo: { fontSize: 44, fontWeight: '900', letterSpacing: -2, color: '#111' },
  tagline: { fontSize: 22, fontWeight: '800', marginTop: 12, color: '#111' },
  subtitle: { fontSize: 15, lineHeight: 21, color: '#666', marginTop: 8, maxWidth: 330 },
  form: { gap: 12 },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E1E1DD', borderRadius: 15, padding: 15, fontSize: 16 },
  button: { backgroundColor: '#111', borderRadius: 15, alignItems: 'center', padding: 16, marginTop: 4 },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#FFF', fontSize: 16, fontWeight: '800' },
  switch: { alignItems: 'center', paddingVertical: 5 },
  switchText: { color: '#111', fontWeight: '700' },
  legal: { textAlign: 'center', color: '#888', fontSize: 11, lineHeight: 16, paddingHorizontal: 12 },
});
