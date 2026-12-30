// Sign in, create an account, verify the email, or reset a forgotten password.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Switch, Text, TouchableOpacity, View } from 'react-native';

import { Button, ErrorBox, Field, Screen, styles as ui } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import * as cognito from '@/lib/cognito';
import { colors } from '@/lib/theme';

type Mode = 'signIn' | 'signUp' | 'confirm' | 'forgot' | 'reset';

const TITLES: Record<Mode, string> = {
  signIn: 'Sign in',
  signUp: 'Create account',
  confirm: 'Verify your email',
  forgot: 'Reset password',
  reset: 'Choose a new password',
};

export default function SignInScreen() {
  const params = useLocalSearchParams<{ mode?: Mode }>();
  const { signIn } = useAuth();
  const [mode, setMode] = useState<Mode>(params.mode === 'signUp' ? 'signUp' : 'signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [ageOk, setAgeOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const cleanEmail = email.trim().toLowerCase();
  const go = (next: Mode, message: string | null = null) => {
    setMode(next);
    setError(null);
    setInfo(message);
  };
  const done = () => (router.canGoBack() ? router.back() : router.replace('/collection'));

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err: any) {
      if (err instanceof cognito.CognitoError && err.code === 'UserNotConfirmedException') {
        await cognito.resendCode(cleanEmail).catch(() => {});
        go('confirm', 'Your email is not verified yet. We sent you a new code.');
      } else {
        setError(err?.message ?? 'Something went wrong. Try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  const submit = () => run(async () => {
    if (!cleanEmail) throw new Error('Enter your email.');
    if (mode === 'signIn') {
      await signIn(cleanEmail, password);
      done();
    } else if (mode === 'signUp') {
      if (!ageOk) throw new Error('You must be 13 or older to create an account.');
      await cognito.signUp(cleanEmail, password);
      go('confirm', `We emailed a 6-digit code to ${cleanEmail}.`);
    } else if (mode === 'confirm') {
      await cognito.confirmSignUp(cleanEmail, code);
      await signIn(cleanEmail, password);
      // Record the age confirmation from the sign-up form on the new account
      if (ageOk) await api('/me', { method: 'PATCH', json: { birth_year_ok: true } }).catch(() => {});
      done();
    } else if (mode === 'forgot') {
      await cognito.forgotPassword(cleanEmail);
      setCode('');
      setPassword('');
      go('reset', `If an account exists for ${cleanEmail}, we emailed it a reset code.`);
    } else if (mode === 'reset') {
      await cognito.confirmForgotPassword(cleanEmail, code, password);
      await signIn(cleanEmail, password);
      done();
    }
  });

  const showPassword = mode === 'signIn' || mode === 'signUp' || mode === 'reset' || (mode === 'confirm' && !password);
  const showCode = mode === 'confirm' || mode === 'reset';

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen padTop={false}>
        <Text style={[ui.title, { fontSize: 26, letterSpacing: 2, marginBottom: 6 }]}>{TITLES[mode]}</Text>
        <Text style={[ui.muted, { marginBottom: 20 }]}>
          {mode === 'signUp' || mode === 'signIn'
            ? 'Save your cards, keep their grades, and track cards you send to PSA.'
            : info}
        </Text>

        <Field
          label="EMAIL" value={email} onChangeText={setEmail} editable={mode !== 'confirm' && mode !== 'reset'}
          autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder="you@example.com"
        />
        {showCode && (
          <Field label="CODE FROM THE EMAIL" value={code} onChangeText={setCode} keyboardType="number-pad"
            autoComplete="one-time-code" placeholder="123456" maxLength={6} />
        )}
        {showPassword && (
          <Field
            label={mode === 'signIn' || mode === 'confirm' ? 'PASSWORD' : 'NEW PASSWORD'}
            value={password} onChangeText={setPassword} secureTextEntry
            autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
            placeholder={mode === 'signIn' || mode === 'confirm' ? '' : 'At least 8 characters'}
            onSubmitEditing={submit}
          />
        )}
        {mode === 'signUp' && (
          <View style={[ui.row, { marginBottom: 16 }]}>
            <Switch value={ageOk} onValueChange={setAgeOk} trackColor={{ true: colors.accent, false: colors.border }} />
            <Text style={[ui.muted, { flex: 1 }]}>I am 13 or older</Text>
          </View>
        )}

        <ErrorBox message={error} />
        <Button
          label={{ signIn: 'SIGN IN', signUp: 'CREATE ACCOUNT', confirm: 'VERIFY', forgot: 'SEND RESET CODE', reset: 'SET PASSWORD' }[mode]}
          onPress={submit} loading={busy}
        />

        <View style={{ gap: 14, marginTop: 6 }}>
          {mode === 'signIn' && (
            <>
              <Link label="New here? Create an account" onPress={() => go('signUp')} />
              <Link label="Forgot your password?" onPress={() => go('forgot', 'Enter your email and we will send you a reset code.')} />
            </>
          )}
          {mode === 'signUp' && <Link label="Already have an account? Sign in" onPress={() => go('signIn')} />}
          {mode === 'confirm' && (
            <Link label="Send a new code" onPress={() => run(async () => {
              await cognito.resendCode(cleanEmail);
              setInfo(`We sent a new code to ${cleanEmail}.`);
            })} />
          )}
          {(mode === 'forgot' || mode === 'reset' || mode === 'confirm') && (
            <Link label="Back to sign in" onPress={() => go('signIn')} />
          )}
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <TouchableOpacity onPress={onPress}>
      <Text style={{ color: colors.accent, fontSize: 14, fontWeight: '600', textAlign: 'center' }}>{label}</Text>
    </TouchableOpacity>
  );
}
