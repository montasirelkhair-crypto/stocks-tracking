/** Dark theme tokens used across the app. */
export const colors = {
  bg: '#0B0D10',
  surface: '#14171C',
  surfaceAlt: '#1B1F26',
  border: '#262B33',
  text: '#E8EAED',
  textDim: '#9AA1AB',
  textFaint: '#697079',
  accent: '#4ADE80',
  accentDark: '#166534',
  warn: '#FBBF24',
  danger: '#F87171',
  info: '#60A5FA',
  crypto: '#F7931A',
  stock: '#60A5FA',
  /** Per scoring-group bar colors. */
  groups: {
    momentum: '#4ADE80',
    volume: '#60A5FA',
    social: '#C084FC',
    catalyst: '#FBBF24',
    plausibility: '#2DD4BF',
    penalty: '#F87171',
  } as Record<string, string>,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
} as const;

export const font = {
  mono: 'Menlo',
} as const;

export function scoreColor(score: number): string {
  if (score >= 70) return colors.accent;
  if (score >= 50) return colors.warn;
  return colors.danger;
}
