import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme';

/** One factor row: label, score bar and human explanation. */
export function FactorBar({
  label,
  detail,
  score,
  color,
}: {
  label: string;
  detail: string;
  score: number | null;
  color: string;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.top}>
        <Text style={styles.label}>{label}</Text>
        <Text style={[styles.score, { color: score == null ? colors.textFaint : color }]}>
          {score == null ? '—' : Math.round(score)}
        </Text>
      </View>
      <View style={styles.track}>
        {score != null ? (
          <View style={[styles.fill, { width: `${Math.min(100, Math.max(2, score))}%`, backgroundColor: color }]} />
        ) : null}
      </View>
      <Text style={styles.detail} numberOfLines={2}>
        {detail}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { marginBottom: 10 },
  top: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  label: { color: colors.text, fontSize: 12, fontWeight: '600' },
  score: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 2 },
  detail: { color: colors.textDim, fontSize: 11, marginTop: 3 },
});
