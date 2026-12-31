import { createClient } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('CloseUp: variables EXPO_PUBLIC_SUPABASE_URL et EXPO_PUBLIC_SUPABASE_ANON_KEY manquantes. Copie app/.env.example vers app/.env puis renseigne les valeurs Supabase.');
}

// Expo Go uses its development URL; installed builds use closeup://auth/confirm.
export const emailConfirmationRedirect = Linking.createURL('auth/confirm');

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

// Recovery runs in memory, isolated from the main app session and navigation.
export const recoveryClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storageKey: 'closeup-password-recovery',
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
});
