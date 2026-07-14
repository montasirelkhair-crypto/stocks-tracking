import React, { useEffect } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Disclaimer } from '../../src/components/Disclaimer';
import { ProgressBar } from '../../src/components/ProgressBar';
import { Screen } from '../../src/components/Screen';
import { fmtDate, fmtPct } from '../../src/lib/format';
import { usePerformance } from '../../src/store/performance';
import { colors, radii, spacing } from '../../src/theme';
import type { PerfBucket, StoredPick } from '../../src/types';

export default function PerformanceScreen() {
  const { buckets, rows, loading, load, refresh } = usePerformance();

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Screen>
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={() => {
              void refresh();
            }}
            tintColor={colors.textDim}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>Performance</Text>
        <Text style={styles.subtitle}>
          Every sweep's Top 10s are graded at +7d and +30d against BTC (crypto) and SPY (stocks).
          Pull to refresh grades.
        </Text>

        {buckets ? (
          <>
            <BucketCard title="Crypto picks" bucket={buckets.crypto} benchName="BTC" />
            <BucketCard title="Stock picks" bucket={buckets.stock} benchName="SPY" />
          </>
        ) : null}

        <Text style={styles.sectionTitle}>Pick history</Text>
        {rows.length === 0 ? (
          <Text style={styles.empty}>No graded picks yet — run a sweep and come back in a week.</Text>
        ) : (
          rows.slice(0, 60).map((r) => <HistoryRow key={r.id} row={r} />)
        )}
        <Disclaimer />
      </ScrollView>
    </Screen>
  );
}

function BucketCard({
  title,
  bucket,
  benchName,
}: {
  title: string;
  bucket: PerfBucket;
  benchName: string;
}) {
  const hitRate = (n: number) => (bucket.hitBase > 0 ? n / bucket.hitBase : 0);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.cardMeta}>
        {bucket.totalPicks} picks · {bucket.graded7} graded @7d · {bucket.graded30} @30d
      </Text>

      {bucket.hitBase > 0 ? (
        <View style={styles.hitBlock}>
          <HitRow label="reached +25%" fraction={hitRate(bucket.hit25)} count={bucket.hit25} base={bucket.hitBase} />
          <HitRow label="reached +50%" fraction={hitRate(bucket.hit50)} count={bucket.hit50} base={bucket.hitBase} />
          <HitRow label="reached +100%" fraction={hitRate(bucket.hit100)} count={bucket.hit100} base={bucket.hitBase} />
        </View>
      ) : (
        <Text style={styles.pending}>Hit-rates appear once picks are ≥7 days old.</Text>
      )}

      <View style={styles.statRow}>
        <Stat label="mean +7d" value={bucket.mean7} bench={bucket.meanBench7} benchName={benchName} />
        <Stat label="median +7d" value={bucket.median7} />
      </View>
      <View style={styles.statRow}>
        <Stat label="mean +30d" value={bucket.mean30} bench={bucket.meanBench30} benchName={benchName} />
        <Stat label="median +30d" value={bucket.median30} />
      </View>
    </View>
  );
}

function HitRow({
  label,
  fraction,
  count,
  base,
}: {
  label: string;
  fraction: number;
  count: number;
  base: number;
}) {
  return (
    <View style={styles.hitRow}>
      <Text style={styles.hitLabel}>{label}</Text>
      <View style={styles.hitBar}>
        <ProgressBar progress={fraction} color={colors.accent} />
      </View>
      <Text style={styles.hitValue}>
        {(fraction * 100).toFixed(0)}% ({count}/{base})
      </Text>
    </View>
  );
}

function Stat({
  label,
  value,
  bench,
  benchName,
}: {
  label: string;
  value: number | null;
  bench?: number | null;
  benchName?: string;
}) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text
        style={[
          styles.statValue,
          value != null ? { color: value >= 0 ? colors.accent : colors.danger } : null,
        ]}
      >
        {value != null ? fmtPct(value * 100) : '—'}
      </Text>
      {bench != null && benchName ? (
        <Text style={styles.statBench}>
          {benchName} {fmtPct(bench * 100)} · α {fmtPct((value ?? 0) * 100 - bench * 100)}
        </Text>
      ) : null}
    </View>
  );
}

function HistoryRow({ row }: { row: StoredPick }) {
  const ret = (v: number | null) =>
    v == null ? (
      <Text style={styles.histPending}>—</Text>
    ) : (
      <Text style={[styles.histRet, { color: v >= 0 ? colors.accent : colors.danger }]}>
        {fmtPct(v * 100)}
      </Text>
    );
  return (
    <View style={styles.histRow}>
      <View style={styles.histLeft}>
        <Text style={styles.histSymbol}>
          {row.asset === 'crypto' ? '🪙' : '📈'} {row.symbol}
          {row.streak >= 2 ? ` 🔥×${row.streak}` : ''}
        </Text>
        <Text style={styles.histMeta}>
          {fmtDate(row.pickedAt)} · score {Math.round(row.score)} · #{row.rank}
        </Text>
      </View>
      <View style={styles.histCol}>
        <Text style={styles.histColLabel}>+7d</Text>
        {ret(row.r7)}
      </View>
      <View style={styles.histCol}>
        <Text style={styles.histColLabel}>+30d</Text>
        {ret(row.r30)}
      </View>
      <View style={styles.histCol}>
        <Text style={styles.histColLabel}>max</Text>
        {ret(row.rMax)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 24, fontWeight: '800', paddingTop: spacing.sm },
  subtitle: { color: colors.textFaint, fontSize: 12, marginTop: 4, marginBottom: spacing.md, lineHeight: 17 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  cardTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
  cardMeta: { color: colors.textFaint, fontSize: 11, marginTop: 2, marginBottom: spacing.sm },
  hitBlock: { marginBottom: spacing.sm },
  hitRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  hitLabel: { color: colors.textDim, fontSize: 12, width: 105 },
  hitBar: { flex: 1, marginHorizontal: 8 },
  hitValue: { color: colors.text, fontSize: 11, fontWeight: '600', width: 76, textAlign: 'right', fontVariant: ['tabular-nums'] },
  pending: { color: colors.textFaint, fontSize: 12, marginBottom: spacing.sm },
  statRow: { flexDirection: 'row', gap: spacing.md, marginBottom: 6 },
  stat: { flex: 1 },
  statLabel: { color: colors.textFaint, fontSize: 10, textTransform: 'uppercase' },
  statValue: { color: colors.text, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statBench: { color: colors.textFaint, fontSize: 10, marginTop: 1 },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginTop: spacing.sm, marginBottom: spacing.sm },
  empty: { color: colors.textFaint, fontSize: 13, marginBottom: spacing.lg },
  histRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
    marginBottom: 6,
  },
  histLeft: { flex: 1 },
  histSymbol: { color: colors.text, fontSize: 13, fontWeight: '700' },
  histMeta: { color: colors.textFaint, fontSize: 10, marginTop: 1 },
  histCol: { width: 62, alignItems: 'flex-end' },
  histColLabel: { color: colors.textFaint, fontSize: 9, textTransform: 'uppercase' },
  histRet: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  histPending: { color: colors.textFaint, fontSize: 12 },
});
