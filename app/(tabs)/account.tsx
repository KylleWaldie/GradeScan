import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Switch, Text, View } from 'react-native';

import { Box, Button, ErrorBox, Header, Screen, SectionTitle, styles as ui } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { confirmAction } from '@/lib/photos';
import { colors } from '@/lib/theme';
import type { Me } from '@/lib/types';

export default function AccountScreen() {
  const { status, email, signOut, devSignIn } = useAuth();
  const [me, setMe] = useState<Me | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    if (status !== 'signedIn') return setMe(null);
    api<Me>('/me').then(setMe).catch(err => setError(err.message));
  }, [status]));

  const setConsent = async (value: boolean) => {
    setBusy('consent');
    setError(null);
    try {
      setMe(await api<Me>('/me', { method: 'PATCH', json: { consent_training: value } }));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const deleteAccount = async () => {
    const ok = await confirmAction(
      'Delete your account?',
      'This permanently deletes your login, your collection, and every photo you saved. It cannot be undone.',
      'Delete everything');
    if (!ok) return;
    setBusy('delete');
    setError(null);
    try {
      await api('/me', { method: 'DELETE' });
      await signOut();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  if (status === 'loading') return <Screen><ActivityIndicator color={colors.accent} /></Screen>;

  if (status === 'signedOut') {
    return (
      <Screen>
        <Header eyebrow="GRADESCAN" title="ACCOUNT" />
        <Text style={[ui.muted, { marginBottom: 20 }]}>
          Grading works without an account. Sign in to save cards to a collection and keep their grades.
        </Text>
        <Button label="SIGN IN" onPress={() => router.push('/sign-in')} />
        <Button label="Create an account" kind="secondary" onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'signUp' } })} />
        {devSignIn && (
          <Button label="Dev login (local server only)" kind="secondary" onPress={devSignIn} style={{ marginTop: 20 }} />
        )}
      </Screen>
    );
  }

  return (
    <Screen>
      <Header eyebrow="GRADESCAN" title="ACCOUNT" />
      <ErrorBox message={error} />

      <Box>
        <Text style={ui.dim}>Signed in as</Text>
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: '800', marginTop: 2 }}>{email}</Text>
        {me && <Text style={[ui.dim, { marginTop: 8 }]}>{me.card_count} card{me.card_count === 1 ? '' : 's'} in your collection</Text>}
      </Box>

      <SectionTitle>PRIVACY</SectionTitle>
      <Box>
        <View style={[ui.row, { justifyContent: 'space-between' }]}>
          <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700', flex: 1 }}>Help improve grading</Text>
          {me ? (
            <Switch value={me.consent_training} onValueChange={setConsent} disabled={busy === 'consent'}
              trackColor={{ true: colors.accent, false: colors.border }} />
          ) : <ActivityIndicator color={colors.accent} />}
        </View>
        <Text style={[ui.dim, { marginTop: 8, lineHeight: 18 }]}>
          When this is on, photos of cards you grade from now on, and the real PSA grades you report, may be used to
          train GradeScan&apos;s grading model. Turning it off doesn&apos;t affect anything else. Off by default.
        </Text>
      </Box>

      <Button label="Sign out" kind="secondary" onPress={signOut} />
      <Button label="Delete account" kind="danger" onPress={deleteAccount} loading={busy === 'delete'} style={{ marginTop: 20 }} />
    </Screen>
  );
}
