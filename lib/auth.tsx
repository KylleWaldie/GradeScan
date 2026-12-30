// Who is signed in. Wrap the app in <AuthProvider> and read it anywhere with useAuth().
//
// The tokens from Cognito are saved on the device so people stay signed in. The access token
// lasts about an hour; getToken() quietly swaps the refresh token for a new one when it expires.
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { connectAuth } from './api';
import * as cognito from './cognito';
import { IS_LOCAL_API } from './config';
import { getItem, removeItem, setItem } from './storage';

type Status = 'loading' | 'signedOut' | 'signedIn';

type AuthState = {
  status: Status;
  email: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  devSignIn: (() => Promise<void>) | null;   // local Docker backend only
  getToken: () => Promise<string | null>;
};

const AuthContext = createContext<AuthState | null>(null);

// Each token is saved under its own key: secure storage on phones has a size limit per value
const KEYS = { access: 'gs_access', id: 'gs_id', refresh: 'gs_refresh', expires: 'gs_expires', dev: 'gs_dev' };

async function saveTokens(t: cognito.Tokens) {
  await Promise.all([
    setItem(KEYS.access, t.accessToken),
    setItem(KEYS.id, t.idToken),
    setItem(KEYS.refresh, t.refreshToken),
    setItem(KEYS.expires, String(t.expiresAt)),
  ]);
}

async function clearTokens() {
  await Promise.all(Object.values(KEYS).map(removeItem));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [email, setEmail] = useState<string | null>(null);
  const tokens = useRef<cognito.Tokens | null>(null);
  const devUser = useRef<string | null>(null);
  const refreshing = useRef<Promise<string | null> | null>(null);

  const signOut = useCallback(async () => {
    const refreshToken = tokens.current?.refreshToken;
    tokens.current = null;
    devUser.current = null;
    setEmail(null);
    setStatus('signedOut');
    await clearTokens();
    if (refreshToken) cognito.revoke(refreshToken).catch(() => {});   // best effort
  }, []);

  const getToken = useCallback(async (): Promise<string | null> => {
    if (devUser.current) return devUser.current;
    const t = tokens.current;
    if (!t) return null;
    if (t.expiresAt - 60_000 > Date.now()) return t.accessToken;
    // Expired: get new tokens once, even if several requests ask at the same time
    refreshing.current ??= cognito
      .refresh(t.refreshToken)
      .then(async fresh => {
        tokens.current = fresh;
        await saveTokens(fresh);
        return fresh.accessToken;
      })
      .catch(async err => {
        if (err instanceof cognito.CognitoError && err.code === 'NetworkError') return t.accessToken;   // offline: try anyway
        await signOut();   // refresh token expired or revoked: sign in again
        return null;
      })
      .finally(() => {
        refreshing.current = null;
      });
    return refreshing.current;
  }, [signOut]);

  // On start-up: restore a saved login
  useEffect(() => {
    (async () => {
      const [access, id, refreshToken, expires, dev] = await Promise.all(
        [KEYS.access, KEYS.id, KEYS.refresh, KEYS.expires, KEYS.dev].map(getItem));
      if (dev && IS_LOCAL_API) {
        devUser.current = dev;
        setEmail(`${dev} (dev login)`);
        setStatus('signedIn');
      } else if (access && id && refreshToken) {
        tokens.current = { accessToken: access, idToken: id, refreshToken, expiresAt: Number(expires) || 0 };
        setEmail(cognito.tokenClaims(id).email ?? null);
        setStatus('signedIn');
      } else {
        setStatus('signedOut');
      }
    })();
  }, []);

  useEffect(() => connectAuth(getToken, () => void signOut()), [getToken, signOut]);

  const signIn = useCallback(async (userEmail: string, password: string) => {
    const t = await cognito.signIn(userEmail.trim().toLowerCase(), password);
    tokens.current = t;
    devUser.current = null;
    await saveTokens(t);
    setEmail(cognito.tokenClaims(t.idToken).email ?? userEmail);
    setStatus('signedIn');
  }, []);

  const devSignIn = useMemo(() => (IS_LOCAL_API && __DEV__ ? async () => {
    devUser.current = 'dev-tester';
    await setItem(KEYS.dev, 'dev-tester');
    setEmail('dev-tester (dev login)');
    setStatus('signedIn');
  } : null), []);

  const value = useMemo(() => ({ status, email, signIn, signOut, devSignIn, getToken }),
    [status, email, signIn, signOut, devSignIn, getToken]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
