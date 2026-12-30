// Shared pieces so every screen looks the same.
import { Image } from 'expo-image';
import { ReactNode } from 'react';
import {
  ActivityIndicator, Platform, RefreshControl, ScrollView, StyleProp, StyleSheet, Text, TextInput,
  TextInputProps, TouchableOpacity, View, ViewStyle,
} from 'react-native';

import { colors, gradeColor, STATUS_LABELS, type CardStatus } from '@/lib/theme';

export function Screen({ children, refreshing, onRefresh, padTop = true }: {
  children: ReactNode; refreshing?: boolean; onRefresh?: () => void; padTop?: boolean;
}) {
  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.scroll, padTop && styles.padTop]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.accent} /> : undefined}
      >
        {children}
      </ScrollView>
    </View>
  );
}

export function Header({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <View style={styles.header}>
      <Text style={styles.eyebrow}>{eyebrow}</Text>
      <Text style={styles.title}>{title}</Text>
      <View style={styles.headerLine} />
    </View>
  );
}

type ButtonKind = 'primary' | 'secondary' | 'danger';
export function Button({ label, onPress, kind = 'primary', loading, disabled, style }: {
  label: string; onPress: () => void; kind?: ButtonKind; loading?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const primary = kind === 'primary';
  return (
    <TouchableOpacity
      style={[styles.button, styles[kind], (disabled || loading) && styles.disabled, style]}
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.8}
    >
      {loading ? (
        <ActivityIndicator color={primary ? colors.bg : colors.muted} size="small" />
      ) : (
        <Text style={[styles.buttonText, !primary && styles.buttonTextSecondary, kind === 'danger' && { color: colors.danger }]}>
          {label}
        </Text>
      )}
    </TouchableOpacity>
  );
}

export function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <View style={styles.errorBox}>
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const { label, style, ...rest } = props;
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput placeholderTextColor={colors.dim} style={[styles.input, style]} {...rest} />
    </View>
  );
}

export function Box({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.box, style]}>{children}</View>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

/** A card picture, or a placeholder when there is none (new sets often have no official image yet). */
export function CardImage({ uri, fallbackUri, style, label }: {
  uri?: string | null; fallbackUri?: string | null; style?: StyleProp<ViewStyle>; label?: string;
}) {
  const source = uri || fallbackUri;
  return (
    <View style={[styles.cardImageBox, style]}>
      {source ? (
        <Image source={{ uri: source }} style={StyleSheet.absoluteFill} contentFit="contain" transition={150} />
      ) : (
        <View style={styles.cardImagePlaceholder}>
          <Text style={{ fontSize: 28 }}>🃏</Text>
          <Text style={styles.placeholderText}>No image yet</Text>
        </View>
      )}
      {label && (
        <View style={styles.imageLabel}>
          <Text style={styles.imageLabelText}>{label}</Text>
        </View>
      )}
    </View>
  );
}

/** A grade. `estimate` labels it "Est." so it's never mistaken for a real PSA grade. */
export function GradeBadge({ grade, size = 'small', estimate = false }: {
  grade: number | null | undefined; size?: 'small' | 'large'; estimate?: boolean;
}) {
  if (!grade) return null;
  const color = gradeColor(grade);
  const large = size === 'large';
  return (
    <View style={[styles.badge, { borderColor: color }, large && styles.badgeLarge, estimate && { borderStyle: 'dashed' }]}>
      <Text style={[styles.badgeText, { color }, large && styles.badgeTextLarge]}>{estimate ? 'Est.' : 'PSA'} {grade}</Text>
    </View>
  );
}

export function StatusPill({ status }: { status: CardStatus }) {
  const color = status === 'graded' ? colors.success : status === 'sent_to_psa' ? colors.warning : colors.muted;
  return (
    <View style={[styles.pill, { borderColor: color + '66' }]}>
      <Text style={[styles.pillText, { color }]}>{STATUS_LABELS[status]}</Text>
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.chip, active && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 20, paddingBottom: 40, width: '100%', maxWidth: 520, alignSelf: 'center' },
  padTop: { paddingTop: Platform.OS === 'ios' ? 60 : 40 },
  header: { marginBottom: 24 },
  eyebrow: { color: '#444455', fontSize: 11, fontWeight: '700', letterSpacing: 4, marginBottom: 4 },
  title: { color: colors.text, fontSize: 32, fontWeight: '900', letterSpacing: 5 },
  headerLine: { width: 48, height: 3, backgroundColor: colors.accent, marginTop: 12, borderRadius: 2 },
  button: { borderRadius: 12, paddingVertical: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  primary: { backgroundColor: colors.accent },
  secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  danger: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.danger + '55' },
  disabled: { opacity: 0.5 },
  buttonText: { color: colors.bg, fontSize: 14, fontWeight: '900', letterSpacing: 2 },
  buttonTextSecondary: { color: colors.muted, fontWeight: '700' },
  errorBox: { backgroundColor: '#1A0A0A', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#FF3B3B44', marginBottom: 14 },
  errorText: { color: colors.danger, fontSize: 14 },
  field: { marginBottom: 14 },
  fieldLabel: { color: colors.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1, marginBottom: 6 },
  input: {
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 10,
    color: colors.text, fontSize: 16, paddingHorizontal: 14, paddingVertical: 12,
  },
  box: { backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 18, marginBottom: 16 },
  sectionTitle: { color: colors.dim, fontSize: 11, fontWeight: '800', letterSpacing: 3, marginBottom: 10, marginTop: 6 },
  cardImageBox: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  cardImagePlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  placeholderText: { color: colors.dim, fontSize: 11 },
  imageLabel: { position: 'absolute', top: 6, left: 6, backgroundColor: '#0A0A0FCC', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  imageLabelText: { color: colors.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1.5 },
  badge: { borderWidth: 1.5, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, alignSelf: 'flex-start' },
  badgeLarge: { borderWidth: 2, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 6 },
  badgeText: { fontSize: 12, fontWeight: '900', letterSpacing: 1 },
  badgeTextLarge: { fontSize: 22 },
  pill: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 2, alignSelf: 'flex-start' },
  pillText: { fontSize: 11, fontWeight: '700' },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 7, backgroundColor: colors.card },
  chipActive: { borderColor: colors.accent, backgroundColor: colors.accent + '22' },
  chipText: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  chipTextActive: { color: colors.accent },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  dim: { color: colors.dim, fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
