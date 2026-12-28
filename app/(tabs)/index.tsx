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
  StatusBar,
  useAnimatedValue,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';

// Config
const API_URL = 'https://enderbearer-pokegrader.hf.space';
const REQUEST_TIMEOUT_MS = 90000;   // Sonnet usually answers in a few seconds; the Space may need to wake up

type Side = 'front' | 'back';

type GradeResult = {
  grade: number;
  grade_low: number;
  grade_high: number;
  model_grade: number;
  sonnet_grade: number | null;
  subscores: { centering: number; corners: number; edges: number; surface: number } | null;
  used_back: boolean;
  sonnet_used: boolean;
  note: string | null;
  message: string;
};

const PSA_COLORS: Record<number, string> = {
  1:  '#FF3B3B',
  2:  '#FF6B3B',
  3:  '#FF9F3B',
  4:  '#FFD23B',
  5:  '#FFEF3B',
  6:  '#C8FF3B',
  7:  '#6BFF6B',
  8:  '#3BFFC8',
  9:  '#3BC8FF',
  10: '#B388FF',
};

// One random ID per install (web) or per launch (phone), so the server's daily limit counts per device
const makeId = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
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
const SESSION_ID = makeId();

// Add a photo to the upload. Browsers need the image as a Blob. On phones, Expo's fetch (SDK 58+)
// no longer accepts React Native's { uri, name, type } parts, so the photo's bytes are read with
// expo-file-system and passed as a part that has name, type and bytes().
async function appendImage(form: FormData, field: Side, uri: string) {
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

export default function App() {
  const [photos, setPhotos] = useState<Record<Side, string | null>>({ front: null, back: null });
  const [activeSide, setActiveSide] = useState<Side>('front');
  const [result, setResult] = useState<GradeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fadeAnim = useAnimatedValue(0);
  const scaleAnim = useAnimatedValue(0.8);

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

  const pickFromGallery = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      setError('Permission to access gallery was denied');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 1 });
    if (!picked.canceled) setPhoto(picked.assets[0].uri);
  };

  const takePhoto = async () => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      setError('Permission to access camera was denied');
      return;
    }
    const picked = await ImagePicker.launchCameraAsync({ allowsEditing: true, quality: 1 });
    if (!picked.canceled) setPhoto(picked.assets[0].uri);
  };

  const gradeCard = async () => {
    if (!photos.front) return;
    setLoading(true);
    setError(null);
    setResult(null);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const form = new FormData();
      await appendImage(form, 'front', photos.front);
      if (photos.back) await appendImage(form, 'back', photos.back);

      // No Content-Type header: fetch adds the multipart boundary itself
      const response = await fetch(`${API_URL}/grade`, {
        method: 'POST',
        body: form,
        headers: { 'X-Device-ID': getDeviceId() },
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setError(`Grading failed: ${data?.detail ?? response.status}`);
        return;
      }
      setResult(data as GradeResult);
      animateResult();
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setError('Request timed out. The server may be waking up; try again in a minute.');
      } else {
        console.warn('Grading request failed:', err);
        setError(`Could not connect to the grading server. Check your internet connection. (${err?.message ?? err})`);
      }
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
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
      <StatusBar barStyle="light-content" />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.headerEyebrow}>POKEMON CARD</Text>
          <Text style={styles.headerTitle}>PSA GRADER</Text>
          <View style={styles.headerLine} />
        </View>

        {/* Front and back photos */}
        <View style={styles.slotRow}>{(['front', 'back'] as Side[]).map(renderSlot)}</View>
        <Text style={styles.hint}>
          Adding the {activeSide}. Lay the card flat in good light, fill the frame, and avoid glare.
        </Text>

        {/* Action Buttons */}
        <View style={styles.buttonRow}>
          <TouchableOpacity style={styles.actionButton} onPress={takePhoto}>
            <Text style={styles.buttonIcon}>📷</Text>
            <Text style={styles.buttonLabel}>Camera</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionButton} onPress={pickFromGallery}>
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

            <TouchableOpacity style={styles.resetButton} onPress={reset}>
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
