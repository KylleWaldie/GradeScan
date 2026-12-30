import { Stack } from 'expo-router';
import { StatusBar } from 'react-native';

import { AuthProvider } from '@/lib/auth';
import { colors } from '@/lib/theme';

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar barStyle="light-content" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '800' },
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="sign-in" options={{ title: 'Account', presentation: 'modal' }} />
        <Stack.Screen name="scan" options={{ title: 'Add a card' }} />
        <Stack.Screen name="card/[id]" options={{ title: 'Card' }} />
      </Stack>
    </AuthProvider>
  );
}
