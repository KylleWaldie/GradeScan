// One card: photos, status, grading history, PSA report, prices, notes, delete.
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, Text, View } from 'react-native';

import {
  Box, Button, CardImage, Chip, ErrorBox, Field, GradeBadge, Screen, SectionTitle, StatusPill, styles as ui,
} from '@/components/ui';
import { api, appendImage } from '@/lib/api';
import { confirmAction, getPhoto } from '@/lib/photos';
import { colors, STATUS_LABELS, type CardStatus } from '@/lib/theme';
import type { CardDetail, PsaPrices } from '@/lib/types';

const STATUSES: CardStatus[] = ['raw', 'sent_to_psa', 'graded'];
const PRICE_LABELS: Record<string, string> = {
  normal: 'Normal', holofoil: 'Holo', reverseHolofoil: 'Reverse holo', '1stEditionHolofoil': '1st Ed. holo',
  '1stEditionNormal': '1st Ed.', unlimitedHolofoil: 'Unlimited holo', unlimited: 'Unlimited',
};
const money = (n: number) => '$' + n.toLocaleString(undefined, { minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0 });
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export default function CardScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [card, setCard] = useState<CardDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [cert, setCert] = useState('');
  const [psaGrade, setPsaGrade] = useState('');
  const [labelUri, setLabelUri] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);   // which action is running

  const load = useCallback(async () => {
    try {
      const c = await api<CardDetail>(`/collection/${id}`);
      setCard(c);
      setNotes(c.notes ?? '');
      setError(null);
    } catch (err: any) {
      setError(err.message);
    }
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));   // reload after grading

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

  const setStatus = (status: CardStatus) => act('status', async () => {
    await api(`/collection/${id}`, { method: 'PATCH', json: { status } });
    await load();
  });

  const saveNotes = () => act('notes', async () => {
    await api(`/collection/${id}`, { method: 'PATCH', json: { notes } });
    await load();
  });

  const addLabelPhoto = () => act('label', async () => {
    const uri = await getPhoto(Platform.OS === 'web' ? 'gallery' : 'camera');
    if (uri) setLabelUri(uri);
  });

  const report = () => act('report', async () => {
    const grade = Number(psaGrade.replace(',', '.'));
    if (!cert.trim() || !grade) throw new Error('Enter the cert number and grade from the PSA label.');
    const form = new FormData();
    form.append('cert_number', cert.trim());
    form.append('psa_grade', String(grade));
    if (labelUri) await appendImage(form, 'label', labelUri);
    await api(`/collection/${id}/report`, { method: 'POST', form });
    setCert('');
    setPsaGrade('');
    setLabelUri(null);
    await load();
  });

  const remove = () => act('delete', async () => {
    const ok = await confirmAction('Delete this card?', 'Its photos and grades will be deleted too. This cannot be undone.');
    if (!ok) return;
    await api(`/collection/${id}`, { method: 'DELETE' });
    router.back();
  });

  if (!card) {
    return (
      <Screen padTop={false}>
        <ErrorBox message={error} />
        {!error && <ActivityIndicator color={colors.accent} />}
      </Screen>
    );
  }

  const latest = card.scans[0];
  const psa = card.psa_reports[0];
  const prices = Object.entries(card.market_prices_usd ?? {});

  return (
    <Screen padTop={false}>
      <Stack.Screen options={{ title: card.name }} />

      <View style={[ui.row, { alignItems: 'stretch', marginBottom: 16 }]}>
        <CardImage uri={card.image_url} style={{ flex: 1, aspectRatio: 0.72 }} label="CATALOG" />
        <CardImage uri={card.front_photo_url ?? latest?.front_photo_url} style={{ flex: 1, aspectRatio: 0.72 }} label="YOUR PHOTO" />
      </View>

      <Text style={{ color: colors.text, fontSize: 24, fontWeight: '900' }}>{card.name}</Text>
      <Text style={[ui.muted, { marginBottom: 10 }]}>
        {[card.set_name, card.number, card.variant].filter(Boolean).join(' · ') || 'Added by hand'}
      </Text>
      <View style={[ui.row, { marginBottom: 20 }]}>
        <StatusPill status={card.status} />
        {psa ? <GradeBadge grade={psa.psa_grade} /> : null}
      </View>

      <ErrorBox message={error} />

      {/* Estimated grade */}
      <SectionTitle>ESTIMATED GRADE</SectionTitle>
      <Box>
        {latest ? (
          <>
            <View style={[ui.row, { marginBottom: 8 }]}>
              <GradeBadge grade={latest.final_grade} size="large" estimate />
              <Text style={ui.muted}>
                Likely {latest.grade_low}–{latest.grade_high}{'\n'}
                <Text style={ui.dim}>{shortDate(latest.created_at)}</Text>
              </Text>
            </View>
            {card.scans.length > 1 && (
              <Text style={ui.dim}>
                Earlier estimates: {card.scans.slice(1, 6).map(s => `${s.final_grade} (${shortDate(s.created_at)})`).join(', ')}
              </Text>
            )}
          </>
        ) : (
          <Text style={[ui.muted, { marginBottom: 4 }]}>Not graded yet.</Text>
        )}
        <Button
          label={latest ? 'GRADE AGAIN' : 'GRADE IT NOW'} style={{ marginTop: 12, marginBottom: 0 }}
          onPress={() => router.push({ pathname: '/', params: { cardId: card.id, cardName: card.name } })}
        />
      </Box>

      {/* Status */}
      <SectionTitle>STATUS</SectionTitle>
      <View style={[ui.row, { gap: 8, marginBottom: 6 }]}>
        {STATUSES.map(s => (
          <Chip key={s} label={STATUS_LABELS[s]} active={card.status === s} onPress={() => setStatus(s)} />
        ))}
      </View>
      <Text style={[ui.dim, { marginBottom: 18 }]}>
        {card.status === 'sent_to_psa' && card.sent_to_psa_at
          ? `Sent ${shortDate(card.sent_to_psa_at)}. When it comes back, report the grade below.`
          : 'Mark it "At PSA" when you send it in.'}
      </Text>

      {/* PSA result */}
      <SectionTitle>PSA RESULT</SectionTitle>
      <Box>
        {psa ? (
          <>
            <View style={[ui.row, { marginBottom: 6 }]}>
              <GradeBadge grade={psa.psa_grade} size="large" />
              <Text style={ui.muted}>Cert {psa.cert_number}{'\n'}
                <Text style={ui.dim}>{psa.verified ? 'Verified' : 'Waiting for verification'}</Text>
              </Text>
            </View>
            {latest && (
              <Text style={ui.dim}>GradeScan estimated PSA {latest.final_grade}. Thanks, this helps improve the estimates.</Text>
            )}
          </>
        ) : (
          <>
            <Text style={[ui.muted, { marginBottom: 14 }]}>Got it back from PSA? Report the grade to keep track of it and help train GradeScan.</Text>
            <Field label="CERT NUMBER" value={cert} onChangeText={setCert} keyboardType="number-pad" placeholder="On the PSA label" />
            <Field label="PSA GRADE" value={psaGrade} onChangeText={setPsaGrade} keyboardType="decimal-pad" placeholder="1–10, e.g. 8.5" />
            <Button
              kind="secondary" label={labelUri ? 'Label photo added ✓' : 'Add a photo of the label (optional)'}
              onPress={addLabelPhoto} loading={busy === 'label'}
            />
            <Button label="REPORT GRADE" onPress={report} loading={busy === 'report'} style={{ marginBottom: 0 }} />
          </>
        )}
      </Box>

      {/* Price */}
      {prices.length > 0 && (
        <>
          <SectionTitle>MARKET PRICE (RAW, TCGPLAYER)</SectionTitle>
          <Box>
            {prices.map(([variant, price]) => (
              <View key={variant} style={[ui.row, { justifyContent: 'space-between' }]}>
                <Text style={ui.muted}>{PRICE_LABELS[variant] ?? variant}</Text>
                <Text style={{ color: colors.text, fontWeight: '800' }}>${price.toFixed(2)}</Text>
              </View>
            ))}
          </Box>
        </>
      )}

      {/* Slab prices */}
      <SlabPrices
        cardId={card.id}
        // The grades that matter for this card: the real one if reported, else the estimate's range
        focus={psa ? [psa.psa_grade] : latest ? range(latest.grade_low ?? latest.final_grade, latest.grade_high ?? latest.final_grade) : []}
      />

      {/* Notes */}
      <SectionTitle>NOTES</SectionTitle>
      <Field label="" value={notes} onChangeText={setNotes} multiline placeholder="Where you bought it, condition, anything else"
        style={{ minHeight: 70, textAlignVertical: 'top' }} />
      {notes !== (card.notes ?? '') && <Button kind="secondary" label="Save notes" onPress={saveNotes} loading={busy === 'notes'} />}

      <Button kind="danger" label="Delete card" onPress={remove} loading={busy === 'delete'} style={{ marginTop: 20 }} />
    </Screen>
  );
}

const range = (low: number, high: number) => Array.from({ length: high - low + 1 }, (_, i) => low + i);

/** PSA slab prices from current eBay listings. Shows the card's own grades first; the rest on request. */
function SlabPrices({ cardId, focus }: { cardId: string; focus: number[] }) {
  const [data, setData] = useState<PsaPrices | null>(null);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let live = true;
    api<PsaPrices>('/collection/' + cardId + '/psa-prices', { timeoutMs: 30000 })
      .then(d => { if (live) setData(d); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [cardId]);

  if (failed) return null;     // prices are extra: if eBay is down, the section just isn't shown

  const focused = data?.grades.filter(g => focus.includes(g.grade)) ?? [];
  const shown = showAll || focused.length === 0 ? data?.grades ?? [] : focused;
  const hidden = (data?.grades.length ?? 0) - shown.length;

  return (
    <>
      <SectionTitle>PSA SLAB PRICES (EBAY)</SectionTitle>
      <Box>
        {!data ? (
          <ActivityIndicator color={colors.accent} />
        ) : data.grades.length === 0 ? (
          <Text style={ui.muted}>No PSA copies of this card listed on eBay right now.</Text>
        ) : (
          <>
            {shown.map(g => (
              <View key={g.grade} style={[ui.row, { justifyContent: 'space-between', paddingVertical: 4 }]}>
                <GradeBadge grade={g.grade} />
                <Text style={[ui.dim, { flex: 1, marginLeft: 10 }]}>
                  {g.count} listed · {money(g.low)}–{money(g.high)}
                </Text>
                <Text style={{ color: focus.includes(g.grade) ? colors.accent : colors.text, fontWeight: '800' }}>
                  {money(g.median)}
                </Text>
              </View>
            ))}
            {hidden > 0 && (
              <Pressable onPress={() => setShowAll(true)}>
                <Text style={{ color: colors.accent, fontWeight: '700', marginTop: 8 }}>Show all grades ({hidden} more)</Text>
              </Pressable>
            )}
            <Text style={[ui.dim, { marginTop: 10 }]}>
              Typical asking price of PSA copies listed on eBay right now (Buy It Now, US). Sold prices are usually a bit lower.
            </Text>
            <Pressable onPress={() => Linking.openURL(data.search_url)}>
              <Text style={{ color: colors.accent, fontWeight: '700', marginTop: 8 }}>See the listings on eBay ›</Text>
            </Pressable>
          </>
        )}
      </Box>
    </>
  );
}
