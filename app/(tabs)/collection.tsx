import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';

import { Button, CardImage, Chip, ErrorBox, GradeBadge, Header, Screen, StatusPill, styles as ui } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { colors, STATUS_LABELS, type CardStatus } from '@/lib/theme';
import type { Card } from '@/lib/types';

const FILTERS: (CardStatus | 'all')[] = ['all', 'raw', 'sent_to_psa', 'graded'];

export default function CollectionScreen() {
  const { status } = useAuth();
  const [cards, setCards] = useState<Card[] | null>(null);
  const [filter, setFilter] = useState<CardStatus | 'all'>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setCards(await api<Card[]>('/collection'));
      setError(null);
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  // Reload every time the tab is opened, so new cards and grades show up
  useFocusEffect(useCallback(() => {
    if (status === 'signedIn') load();
    else setCards(null);
  }, [status, load]));

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (status === 'loading') return <Screen><ActivityIndicator color={colors.accent} /></Screen>;

  if (status === 'signedOut') {
    return (
      <Screen>
        <Header eyebrow="YOUR CARDS" title="COLLECTION" />
        <Text style={[ui.muted, { marginBottom: 20 }]}>
          Sign in to save your cards, keep each card&apos;s grades, and track cards you send to PSA.
        </Text>
        <Button label="SIGN IN" onPress={() => router.push('/sign-in')} />
        <Button label="Create an account" kind="secondary" onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'signUp' } })} />
      </Screen>
    );
  }

  const shown = (cards ?? []).filter(c => filter === 'all' || c.status === filter);

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Header eyebrow="YOUR CARDS" title="COLLECTION" />
      <Button label="+ ADD A CARD" onPress={() => router.push('/scan')} />

      <View style={[ui.row, { flexWrap: 'wrap', gap: 8, marginBottom: 16 }]}>
        {FILTERS.map(f => (
          <Chip key={f} label={f === 'all' ? `All${cards ? ` (${cards.length})` : ''}` : STATUS_LABELS[f]}
            active={filter === f} onPress={() => setFilter(f)} />
        ))}
      </View>

      <ErrorBox message={error} />
      {cards === null && !error && <ActivityIndicator color={colors.accent} />}
      {cards !== null && shown.length === 0 && (
        <Text style={[ui.muted, { textAlign: 'center', marginTop: 20 }]}>
          {cards.length === 0 ? 'No cards yet. Tap "Add a card" and scan one.' : 'No cards with this status.'}
        </Text>
      )}

      {shown.map(card => (
        <TouchableOpacity
          key={card.id}
          style={[ui.box, ui.row, { padding: 12, marginBottom: 10 }]}
          onPress={() => router.push({ pathname: '/card/[id]', params: { id: card.id } })}
          activeOpacity={0.8}
        >
          <CardImage uri={card.image_url} fallbackUri={card.front_photo_url} style={{ width: 60, height: 84 }} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ color: colors.text, fontSize: 16, fontWeight: '800' }} numberOfLines={1}>{card.name}</Text>
            <Text style={ui.dim} numberOfLines={1}>{[card.set_name, card.number].filter(Boolean).join(' · ') || 'Added by hand'}</Text>
            <View style={[ui.row, { gap: 8, marginTop: 2 }]}>
              <StatusPill status={card.status} />
              {card.psa_grade ? <GradeBadge grade={card.psa_grade} /> : <GradeBadge grade={card.latest_grade} estimate />}
            </View>
          </View>
        </TouchableOpacity>
      ))}
    </Screen>
  );
}
