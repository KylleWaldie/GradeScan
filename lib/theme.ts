export const colors = {
  bg: '#0A0A0F',
  card: '#12121A',
  border: '#1E1E2E',
  accent: '#B388FF',
  text: '#FFFFFF',
  muted: '#AAAACC',
  dim: '#555566',
  danger: '#FF6B6B',
  warning: '#FFD23B',
  success: '#6BFF6B',
};

export const PSA_COLORS: Record<number, string> = {
  1: '#FF3B3B',
  2: '#FF6B3B',
  3: '#FF9F3B',
  4: '#FFD23B',
  5: '#FFEF3B',
  6: '#C8FF3B',
  7: '#6BFF6B',
  8: '#3BFFC8',
  9: '#3BC8FF',
  10: '#B388FF',
};

export const gradeColor = (grade: number | null | undefined) =>
  grade ? PSA_COLORS[Math.round(grade)] ?? colors.text : colors.dim;

export type CardStatus = 'raw' | 'sent_to_psa' | 'graded';

export const STATUS_LABELS: Record<CardStatus, string> = {
  raw: 'Raw',
  sent_to_psa: 'At PSA',
  graded: 'Graded',
};
