import AsyncStorage from '@react-native-async-storage/async-storage';

const key = (userId: string, roomId: string) => `closeup:notification-read:${userId}:${roomId}`;

// The current database protects membership records from client updates.
// A read marker is kept on this device only; no message content is saved.
export async function getLocalReadAt(userId: string, roomId: string): Promise<string | null> {
  try { return await AsyncStorage.getItem(key(userId, roomId)); }
  catch { return null; }
}

export async function markLocalReadAt(userId: string, roomId: string, date: string): Promise<void> {
  try {
    const previous = await getLocalReadAt(userId, roomId);
    if (!previous || Date.parse(date) > Date.parse(previous)) await AsyncStorage.setItem(key(userId, roomId), date);
  } catch { /* A storage failure must not block chat. */ }
}
