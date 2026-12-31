import React, { useEffect } from 'react';
import { Alert, SafeAreaView, StyleSheet } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import RootNavigator from './src/navigation/RootNavigator';
import * as Linking from 'expo-linking';
import { emailConfirmationRedirect, supabase } from './src/lib/supabase';
import { useAppStore } from './src/store/useAppStore';

export default function App() {
  const setSession = useAppStore((s) => s.setSession);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setSession(session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => setSession(session));
    return () => listener.subscription.unsubscribe();
  }, [setSession]);

  useEffect(() => {
    // Only the exact confirmation callback generated for this app is accepted.
    const handledCodes = new Set<string>();
    let active = true;
    if (__DEV__) console.info('CloseUp — URL de confirmation :', emailConfirmationRedirect);

    async function handleConfirmation(url: string | null) {
      if (!active || !url || url.split(/[?#]/, 1)[0] !== emailConfirmationRedirect) return;
      try {
        const { queryParams } = Linking.parse(url);
        const code = queryParams?.code;
        if (typeof code !== 'string' || !code) {
          Alert.alert('Confirmation de compte', 'Si ton e-mail a été confirmé, connecte-toi avec ton mot de passe. Sinon, demande un nouveau lien.');
          return;
        }
        if (handledCodes.has(code)) return;
        handledCodes.add(code);
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) throw error;
      } catch {
        if (active) Alert.alert('Connexion automatique impossible', 'Essaie de te connecter avec ton mot de passe. Si ton e-mail n’est pas confirmé, demande un nouveau lien.');
      }
    }

    const subscription = Linking.addEventListener('url', ({ url }) => { void handleConfirmation(url); });
    void Linking.getInitialURL().then(handleConfirmation).catch(() => undefined);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  return (
    <SafeAreaView style={styles.container}>
      <NavigationContainer>
        <RootNavigator />
      </NavigationContainer>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ container: { flex: 1 } });
