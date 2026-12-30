// Add a card: photo -> GradeScan reads it -> the user confirms which card it is -> saved to the collection.
// Nothing is added until the user taps "Yes, add it".
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';

import { Box, Button, CardImage, ErrorBox, Field, Screen, SectionTitle, styles as ui } from '@/components/ui';
import { api, appendImage } from '@/lib/api';
import { getPhoto } from '@/lib/photos';
import { colors } from '@/lib/theme';
import type { Card, IdentifyResult, Match, SearchResult } from '@/lib/types';

type Step = 'photo' | 'confirm' | 'search';
type Side = 'front' | 'back';
// What the user is about to add: a full match from /identify, or a lighter search result
type Choice = { catalog_id: string; name: string; set_name?: string | null; number?: string | null;
  set_total?: string | null; rarity?: string | null; image_url: string | null; price?: number | null };

const fromMatch = (m: Match): Choice => ({
  ...m, price: Object.values(m.market_prices_usd ?? {})[0] ?? null,
});

/** True when the scan isn't sure: weak top match, or a tie (like an original and its reprint). */
function unsure(matches: Match[]) {
  if (matches.length === 0) return true;
  if (matches[0].match_score < 6) return true;
  return matches.length > 1 && matches[1].match_score >= matches[0].match_score;
}

export default function ScanScreen() {
  const params = useLocalSearchParams<{ front?: string; back?: string }>();
  const [photos, setPhotos] = useState<Record<Side, string | null>>({ front: params.front ?? null, back: params.back ?? null });
  const [step, setStep] = useState<Step>('photo');
  const [result, setResult] = useState<IdentifyResult | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');
  const [number, setNumber] = useState('');
  const [setName, setSetName] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (name: string, action: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    try {
      await action();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const takePhoto = (side: Side, source: 'camera' | 'gallery') => act('photo', async () => {
    const uri = await getPhoto(source);
    if (uri) setPhotos(p => ({ ...p, [side]: uri }));
  });

  const identify = () => act('identify', async () => {
    const form = new FormData();
    await appendImage(form, 'front', photos.front!);
    const r = await api<IdentifyResult>('/identify', { method: 'POST', form });
    setResult(r);
    if (r.matches.length === 0) {
      startSearch(r.printed.name ?? '', r.printed.number ?? '', r.message);
      return;
    }
    setChoice(fromMatch(r.matches[0]));
    setShowAll(unsure(r.matches));
    setStep('confirm');
  });

  const startSearch = (name = '', num = '', message: string | null = null) => {
    setQuery(name);
    setNumber(num);
    setSearchResults(null);
    setError(message);
    setStep('search');
  };

  const search = () => act('search', async () => {
    const q = new URLSearchParams({ q: query.trim() });
    if (number.trim()) q.set('number', number.trim());
    if (setName.trim()) q.set('set', setName.trim());
    setSearchResults(await api<SearchResult[]>(`/cards/search?${q}`));
  });

  const add = (manualName?: string) => act('add', async () => {
    const form = new FormData();
    if (manualName) form.append('name', manualName);
    else form.append('catalog_id', choice!.catalog_id);
    if (photos.front) await appendImage(form, 'front', photos.front);
    if (photos.back) await appendImage(form, 'back', photos.back);
    const card = await api<Card>('/collection', { method: 'POST', form });
    router.replace({ pathname: '/card/[id]', params: { id: card.id } });
  });

  // ── Step 1: photos ──────────────────────────────────────────────────────────
  if (step === 'photo') {
    return (
      <Screen padTop={false}>
        <Text style={[ui.muted, { marginBottom: 16 }]}>
          Take a photo of the front so GradeScan can tell which card it is. A back photo is optional; both are saved with the card.
        </Text>
        <View style={[ui.row, { alignItems: 'stretch', marginBottom: 12 }]}>
          {(['front', 'back'] as Side[]).map(side => (
            <View key={side} style={{ flex: 1, gap: 8 }}>
              <CardImage uri={photos[side]} style={{ aspectRatio: 0.72 }} label={side.toUpperCase()} />
              <View style={[ui.row, { gap: 6 }]}>
                <Button kind="secondary" label="📷" style={{ flex: 1, paddingVertical: 10 }} onPress={() => takePhoto(side, 'camera')} />
                <Button kind="secondary" label="🖼️" style={{ flex: 1, paddingVertical: 10 }} onPress={() => takePhoto(side, 'gallery')} />
              </View>
            </View>
          ))}
        </View>
        <ErrorBox message={error} />
        <Button label="FIND THIS CARD" onPress={identify} disabled={!photos.front} loading={busy === 'identify'} />
        <Button kind="secondary" label="Search by name instead" onPress={() => startSearch()} />
      </Screen>
    );
  }

  // ── Step 2: "Is this your card?" ────────────────────────────────────────────
  if (step === 'confirm' && choice && result) {
    const others = result.matches.filter(m => m.catalog_id !== choice.catalog_id);
    return (
      <Screen padTop={false}>
        <Text style={{ color: colors.text, fontSize: 22, fontWeight: '900', marginBottom: 4 }}>
          {showAll ? 'Which one is your card?' : 'Is this your card?'}
        </Text>
        <Text style={[ui.muted, { marginBottom: 16 }]}>
          {showAll
            ? 'A few cards look alike. Compare the set symbol, number and any stamps with your photo.'
            : 'Compare it with your photo before adding it.'}
        </Text>

        <View style={[ui.row, { alignItems: 'stretch', marginBottom: 14 }]}>
          <CardImage uri={photos.front} style={{ flex: 1, aspectRatio: 0.72 }} label="YOUR PHOTO" />
          <CardImage uri={choice.image_url} style={{ flex: 1, aspectRatio: 0.72 }} label="CATALOG" />
        </View>
        <ChoiceDetails choice={choice} />

        <ErrorBox message={error} />
        <Button label="YES, ADD IT" onPress={() => add()} loading={busy === 'add'} />

        {others.length > 0 && !showAll && (
          <Button kind="secondary" label="Not this one" onPress={() => setShowAll(true)} />
        )}
        {showAll && others.length > 0 && (
          <>
            <SectionTitle>OTHER POSSIBLE MATCHES</SectionTitle>
            {others.map(m => (
              <ChoiceRow key={m.catalog_id} choice={fromMatch(m)} onPress={() => setChoice(fromMatch(m))} />
            ))}
          </>
        )}
        <Button kind="secondary" label="None of these: search instead" style={{ marginTop: 6 }}
          onPress={() => startSearch(result.printed.name ?? '', '')} />
      </Screen>
    );
  }

  // ── Step 3: search by name ──────────────────────────────────────────────────
  return (
    <Screen padTop={false}>
      <ErrorBox message={error} />
      <Field label="CARD NAME" value={query} onChangeText={setQuery} placeholder="e.g. Pikachu" onSubmitEditing={search} />
      <View style={[ui.row, { alignItems: 'flex-start' }]}>
        <View style={{ flex: 1 }}>
          <Field label="SET (OPTIONAL)" value={setName} onChangeText={setSetName} placeholder="e.g. 30th, Base" onSubmitEditing={search} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="NUMBER (OPTIONAL)" value={number} onChangeText={setNumber} placeholder="e.g. 58" onSubmitEditing={search} />
        </View>
      </View>
      <Text style={[ui.dim, { marginTop: -6, marginBottom: 14 }]}>
        Popular cards have many versions. Add part of the set name to narrow it down.
      </Text>
      <Button label="SEARCH" onPress={search} disabled={query.trim().length < 2} loading={busy === 'search'} />

      {busy === 'add' && <ActivityIndicator color={colors.accent} style={{ marginVertical: 10 }} />}
      {searchResults?.length === 0 && <Text style={[ui.muted, { textAlign: 'center', marginVertical: 10 }]}>No cards found.</Text>}
      {searchResults?.map(r => (
        <ChoiceRow key={r.catalog_id} choice={r} onPress={() => {
          setChoice(r);
          setResult(prev => prev ?? { printed: { name: query, number: null, set_total: null, year: null }, matches: [], message: '' });
          setShowAll(false);
          setStep('confirm');
        }} />
      ))}

      {searchResults !== null && query.trim().length >= 2 && (
        <Button kind="secondary" style={{ marginTop: 10 }} label={`Not listed? Add "${query.trim()}" by hand`}
          onPress={() => add(query.trim())} />
      )}
    </Screen>
  );
}

function ChoiceDetails({ choice }: { choice: Choice }) {
  const number = choice.number ? (choice.set_total ? `${choice.number}/${choice.set_total}` : `#${choice.number}`) : null;
  return (
    <Box style={{ gap: 4 }}>
      <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800' }}>{choice.name}</Text>
      <Text style={ui.muted}>{[choice.set_name, number].filter(Boolean).join(' · ')}</Text>
      {choice.rarity && choice.rarity !== 'None' && <Text style={ui.dim}>{choice.rarity}</Text>}
      {choice.price != null && <Text style={ui.dim}>Market price (raw): ${choice.price.toFixed(2)}</Text>}
      {!choice.image_url && <Text style={ui.dim}>No official image yet; check the set and number on your card.</Text>}
    </Box>
  );
}

function ChoiceRow({ choice, onPress }: { choice: Choice; onPress: () => void }) {
  return (
    <TouchableOpacity style={[ui.box, ui.row, { padding: 10, marginBottom: 8 }]} onPress={onPress} activeOpacity={0.8}>
      <CardImage uri={choice.image_url} style={{ width: 50, height: 70 }} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontWeight: '800' }}>{choice.name}</Text>
        <Text style={ui.dim}>{[choice.set_name, choice.number && `#${choice.number}`].filter(Boolean).join(' · ') || choice.catalog_id}</Text>
      </View>
      <Text style={{ color: colors.accent, fontWeight: '700' }}>Pick</Text>
    </TouchableOpacity>
  );
}
