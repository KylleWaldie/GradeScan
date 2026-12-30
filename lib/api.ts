// Calls to the GradeScan backend. Adds the login token and device ID to every request,
// gives up after a timeout, and turns server errors into readable messages.
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { API_URL } from './config';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Set by the AuthProvider: returns the current login token (refreshing it if needed), or null for guests
let tokenProvider: (() => Promise<string | null>) | null = null;
let onUnauthorized: (() => void) | null = null;
export function connectAuth(getToken: () => Promise<string | null>, signedOut: () => void) {
  tokenProvider = getToken;
  onUnauthorized = signedOut;
}

// One random ID per install (web) or per launch (phone): guests' daily limit counts per device
const makeId = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const SESSION_ID = makeId();
function getDeviceId(): string {
  if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
    let id = localStorage.getItem('gradescan_device_id');
    if (!id) {
      id = makeId();
      localStorage.setItem('gradescan_device_id', id);
    }
    return id;
  }
  return SESSION_ID;
}

type Options = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  json?: object;        // sent as JSON
  form?: FormData;      // sent as a multipart form (photos)
  timeoutMs?: number;
};

export async function api<T = any>(path: string, { method = 'GET', json, form, timeoutMs = 90000 }: Options = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Device-ID': getDeviceId() };
  const token = tokenProvider ? await tokenProvider() : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: any;
  if (json) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;   // no Content-Type header: fetch adds the multipart boundary itself
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { method, headers, body, signal: controller.signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new ApiError(0, 'The request timed out. The server may be waking up; try again in a minute.');
    }
    console.warn(`${method} ${path} failed:`, err);
    throw new ApiError(0, 'Could not connect to the GradeScan server. Check your internet connection.');
  } finally {
    clearTimeout(timer);
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized?.();   // login no longer valid
    const detail = typeof data?.detail === 'string' ? data.detail : `Server error (${res.status})`;
    throw new ApiError(res.status, detail);
  }
  return data as T;
}

// Add a photo to a form. Browsers need the image as a Blob. On phones, Expo's fetch (SDK 58+)
// no longer accepts React Native's { uri, name, type } parts, so the photo's bytes are read with
// expo-file-system and passed as a part that has name, type and bytes().
export async function appendImage(form: FormData, field: string, uri: string) {
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    form.append(field, blob, `${field}.jpg`);
  } else {
    const file = new File(uri);
    const ext = /\.(\w+)$/.exec(file.name)?.[1]?.toLowerCase();
    const type = ext === 'png' ? 'image/png' : 'image/jpeg';
    form.append(field, { name: `${field}.${ext === 'png' ? 'png' : 'jpg'}`, type, bytes: () => file.bytes() } as any);
  }
}
