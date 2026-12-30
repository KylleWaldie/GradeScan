import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  ScrollView,
  Animated,
  Platform,
} from 'react-native';

import { api, appendImage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { getPhoto } from '@/lib/photos';
import { PSA_COLORS } from '@/lib/theme';
import type { GradeResult } from '@/lib/types';

type Side = 'front' | 'back';

export default function App() {
  // Opened from a card in the collection ("Grade it now"): the grade is saved to that card
  const params = useLocalSearchParams<{ cardId?: string; cardName?: string }>();
  const cardId = params.cardId || null;
  const { status } = useAuth();
  const [photos, setPhotos] = useState<Record<Side, string | null>>({ front: null, back: null });
  const [activeSide, setActiveSide] = useState<Side>('front');
  const [result, setResult] = useState<GradeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Created once and kept (useState instead of useAnimatedValue, which react-native-web doesn't have)
  const [fadeAnim] = useState(() => new Animated.Value(0));
  const [scaleAnim] = useState(() => new Animated.Value(0.8));

  const animateResult = () => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
      Animated.spring(scaleAnim, { toValue: 1, tension: 50, friction: 7, useNativeDriver: true }),
    ]).start();
  };

  const resetAnimations = () => {
    fadeAnim.setValue(0);
    scaleAnim.setValue(0.8);
  };

  const setPhoto = (uri: string) => {
    resetAnimations();
    setResult(null);
    setError(null);
    setPhotos(prev => ({ ...prev, [activeSide]: uri }));
    if (activeSide === 'front' && !photos.back) setActiveSide('back');   // go straight on to the back
  };

  const choosePhoto = async (source: 'camera' | 'gallery') => {
    try {
      const uri = await getPhoto(source);
      if (uri) setPhoto(uri);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const gradeCard = async () => {
    if (!photos.front) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const form = new FormData();
      await appendImage(form, 'front', photos.front);
      if (photos.back) await appendImage(form, 'back', photos.back);
      if (cardId) form.append('card_id', cardId);
      setResult(await api<GradeResult>('/grade', { method: 'POST', form }));
      animateResult();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Stop grading for the collection card and go back to plain grading
  const leaveCard = () => {
    reset();
    router.setParams({ cardId: '', cardName: '' });
  };

  const reset = () => {
    setPhotos({ front: null, back: null });
    setActiveSide('front');
    setResult(null);
    setError(null);
    resetAnimations();
  };

  const gradeColor = result ? PSA_COLORS[result.grade] || '#FFFFFF' : '#FFFFFF';

  const renderSlot = (side: Side) => {
    const uri = photos[side];
    const active = activeSide === side;
    return (
      <TouchableOpacity
        key={side}
        style={[styles.slot, active && styles.slotActive]}
        onPress={() => setActiveSide(side)}
        activeOpacity={0.8}
      >
        {uri ? (
          <Image source={{ uri }} style={styles.cardImage} resizeMode="contain" />
        ) : (
          <View style={styles.imagePlaceholder}>
            <Text style={styles.placeholderIcon}>🃏</Text>
            <Text style={styles.placeholderSub}>{side === 'back' ? 'Optional, but more accurate' : 'Required'}</Text>
          </View>
        )}
        <View style={[styles.slotLabel, active && styles.slotLabelActive]}>
          <Text style={[styles.slotLabelText, active && styles.slotLabelTextActive]}>{side.toUpperCase()}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  const subscoreRow = (label: string, value: number) => (
    <View key={label} style={styles.subRow}>
      <Text style={styles.subLabel}>{label}</Text>
      <View style={styles.subTrack}>
        <View style={[styles.subFill, { width: `${value * 10}%`, backgroundColor: PSA_COLORS[value] }]} />
      </View>
      <Text style={styles.subValue}>{value}</Text>
    </View>
  );

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.headerEyebrow}>POKEMON CARD</Text>
          <Text style={styles.headerTitle}>PSA GRADER</Text>
          <View style={styles.headerLine} />
        </View>

        {/* Grading a card from the collection */}
        {cardId && (
          <View style={styles.cardBanner}>
            <Text style={styles.cardBannerText}>
              Grading <Text style={{ fontWeight: '800', color: '#FFFFFF' }}>{params.cardName || 'your card'}</Text>.
              The grade and photos will be saved to it.
            </Text>
            <TouchableOpacity onPress={leaveCard}>
              <Text style={styles.cardBannerLink}>Cancel</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Front and back photos */}
        <View style={styles.slotRow}>{(['front', 'back'] as Side[]).map(renderSlot)}</View>
        <Text style={styles.hint}>
          Adding the {activeSide}. Lay the card flat in good light, fill the frame, and avoid glare.
        </Text>

        {/* Action Buttons */}
        <View style={styles.buttonRow}>
          <TouchableOpacity style={styles.actionButton} onPress={() => choosePhoto('camera')}>
            <Text style={styles.buttonIcon}>📷</Text>
            <Text style={styles.buttonLabel}>Camera</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionButton} onPress={() => choosePhoto('gallery')}>
            <Text style={styles.buttonIcon}>🖼️</Text>
            <Text style={styles.buttonLabel}>Gallery</Text>
          </TouchableOpacity>
        </View>

        {/* Grade Button */}
        {photos.front && !result && (
          <TouchableOpacity
            style={[styles.predictButton, loading && styles.predictButtonDisabled]}
            onPress={gradeCard}
            disabled={loading}
          >
            {loading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator color="#0A0A0F" size="small" />
                <Text style={styles.predictButtonText}>GRADING…</Text>
              </View>
            ) : (
              <Text style={styles.predictButtonText}>
                {photos.back ? 'GRADE THIS CARD' : 'GRADE FRONT ONLY'}
              </Text>
            )}
          </TouchableOpacity>
        )}

        {/* Error */}
        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* Result */}
        {result && (
          <Animated.View
            style={[
              styles.resultContainer,
              { opacity: fadeAnim, transform: [{ scale: scaleAnim }] },
              { borderColor: gradeColor },
            ]}
          >
            <Text style={styles.resultLabel}>ESTIMATED GRADE</Text>
            <Text style={[styles.resultGrade, { color: gradeColor }]}>PSA {result.grade}</Text>
            <Text style={styles.resultRange}>
              Likely PSA {result.grade_low}–{result.grade_high}
            </Text>
            <View style={[styles.resultDivider, { backgroundColor: gradeColor }]} />

            {result.subscores && (
              <View style={styles.subBox}>
                {subscoreRow('Centering', result.subscores.centering)}
                {subscoreRow('Corners', result.subscores.corners)}
                {subscoreRow('Edges', result.subscores.edges)}
                {subscoreRow('Surface', result.subscores.surface)}
              </View>
            )}

            {result.note && <Text style={styles.note}>{result.note}</Text>}

            <Text style={styles.disclaimer}>
              An estimate from photos, not an official grade. GradeScan is not affiliated with PSA.
            </Text>

            {cardId ? (
              <>
                {result.scan_id && <Text style={styles.saved}>Saved to {params.cardName || 'your card'} ✓</Text>}
                <TouchableOpacity style={[styles.saveButton]} onPress={() => { leaveCard(); router.push({ pathname: '/card/[id]', params: { id: cardId } }); }}>
                  <Text style={styles.saveButtonText}>BACK TO THE CARD</Text>
                </TouchableOpacity>
              </>
            ) : status === 'signedIn' ? (
              <TouchableOpacity style={styles.saveButton}
                onPress={() => router.push({ pathname: '/scan', params: { front: photos.front ?? '', back: photos.back ?? '' } })}>
                <Text style={styles.saveButtonText}>ADD TO MY COLLECTION</Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity style={styles.resetButton} onPress={cardId ? leaveCard : reset}>
              <Text style={styles.resetButtonText}>GRADE ANOTHER CARD</Text>
            </TouchableOpacity>
          </Animated.View>
        )}

      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0F',
  },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'ios' ? 60 : 40,
    paddingBottom: 40,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  header: {
    marginBottom: 28,
  },
  headerEyebrow: {
    color: '#444455',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 4,
    marginBottom: 4,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 36,
    fontWeight: '900',
    letterSpacing: 6,
  },
  headerLine: {
    width: 48,
    height: 3,
    backgroundColor: '#B388FF',
    marginTop: 12,
    borderRadius: 2,
  },
  slotRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 10,
  },
  slot: {
    flex: 1,
    height: 240,
    backgroundColor: '#12121A',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#1E1E2E',
  },
  slotActive: {
    borderColor: '#B388FF',
    borderWidth: 2,
  },
  slotLabel: {
    position: 'absolute',
    top: 8,
    left: 8,
    backgroundColor: '#0A0A0FCC',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  slotLabelActive: {
    backgroundColor: '#B388FF',
  },
  slotLabelText: {
    color: '#AAAACC',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 2,
  },
  slotLabelTextActive: {
    color: '#0A0A0F',
  },
  hint: {
    color: '#555566',
    fontSize: 12,
    marginBottom: 16,
  },
  cardImage: {
    width: '100%',
    height: '100%',
  },
  imagePlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  placeholderIcon: {
    fontSize: 40,
    marginBottom: 4,
  },
  placeholderSub: {
    color: '#444455',
    fontSize: 12,
    textAlign: 'center',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  actionButton: {
    flex: 1,
    backgroundColor: '#12121A',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#1E1E2E',
  },
  buttonIcon: {
    fontSize: 24,
    marginBottom: 6,
  },
  buttonLabel: {
    color: '#AAAACC',
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 1,
  },
  predictButton: {
    backgroundColor: '#B388FF',
    borderRadius: 12,
    paddingVertical: 18,
    alignItems: 'center',
    marginBottom: 16,
  },
  predictButtonDisabled: {
    opacity: 0.6,
  },
  predictButtonText: {
    color: '#0A0A0F',
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 3,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  errorBox: {
    backgroundColor: '#1A0A0A',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#FF3B3B44',
    marginBottom: 16,
  },
  errorText: {
    color: '#FF6B6B',
    fontSize: 14,
  },
  resultContainer: {
    backgroundColor: '#12121A',
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    borderWidth: 2,
    marginBottom: 16,
  },
  resultLabel: {
    color: '#555566',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 4,
    marginBottom: 12,
  },
  resultGrade: {
    fontSize: 64,
    fontWeight: '900',
    letterSpacing: 4,
  },
  resultRange: {
    color: '#AAAACC',
    fontSize: 15,
    fontWeight: '600',
    marginTop: 4,
  },
  resultDivider: {
    width: 48,
    height: 2,
    borderRadius: 1,
    marginVertical: 18,
  },
  subBox: {
    width: '100%',
    gap: 10,
    marginBottom: 16,
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  subLabel: {
    color: '#AAAACC',
    fontSize: 13,
    width: 74,
  },
  subTrack: {
    flex: 1,
    height: 8,
    backgroundColor: '#1E1E2E',
    borderRadius: 4,
    overflow: 'hidden',
  },
  subFill: {
    height: '100%',
    borderRadius: 4,
  },
  subValue: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    width: 22,
    textAlign: 'right',
  },
  note: {
    color: '#FFD23B',
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 12,
  },
  disclaimer: {
    color: '#555566',
    fontSize: 11,
    textAlign: 'center',
    marginBottom: 20,
  },
  cardBanner: {
    backgroundColor: '#B388FF1A',
    borderColor: '#B388FF55',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardBannerText: {
    color: '#AAAACC',
    fontSize: 13,
    flex: 1,
  },
  cardBannerLink: {
    color: '#B388FF',
    fontSize: 13,
    fontWeight: '700',
  },
  saved: {
    color: '#6BFF6B',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 12,
  },
  saveButton: {
    backgroundColor: '#B388FF',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 24,
    marginBottom: 10,
  },
  saveButtonText: {
    color: '#0A0A0F',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 2,
  },
  resetButton: {
    borderWidth: 1,
    borderColor: '#333344',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 24,
  },
  resetButtonText: {
    color: '#AAAACC',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 2,
  },
});
