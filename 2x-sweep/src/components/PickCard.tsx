import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { WEIGHT_META } from '../constants/config';
import { fmtPct, fmtPrice, timeAgo } from '../lib/format';
import { colors, radii, scoreColor, spacing } from '../theme';
import type { StoredPick } from '../types';
import { Badge } from './Badge';
import { FactorBar } from './FactorBar';

/** Expandable result card with explainable score breakdown. */
export function PickCard({ pick }: { pick: StoredPick }) {
  const [expanded, setExpanded] = useState(false);
  const p = pick.payload;
  const accent = scoreColor(pick.score);
  const sincePick =
    pick.lastPrice != null && pick.entryPrice > 0 ? pick.lastPrice / pick.entryPrice - 1 : null;

  return (
    <Pressable style={styles.card} onPress={() => setExpanded((e) => !e)}>
      {/* Header row */}
      <View style={styles.header}>
        <Text style={styles.rank}>#{pick.rank}</Text>
        <View style={styles.title}>
          <View style={styles.symbolRow}>
            <Text style={styles.symbol}>{pick.symbol}</Text>
            {pick.streak >= 2 ? (
              <Text style={styles.streak}>🔥×{pick.streak}</Text>
            ) : null}
          </View>
          <Text style={styles.name} numberOfLines={1}>
            {p.name}
          </Text>
        </View>
        <View style={styles.scoreBox}>
          <Text style={[styles.scoreBig, { color: accent }]}>{Math.round(pick.score)}</Text>
          <Text style={styles.scoreCap}>/100</Text>
        </View>
      </View>

      {/* Why line */}
      <Text style={styles.why} numberOfLines={expanded ? 4 : 2}>
        {p.why}
      </Text>

      {/* Quick stats strip */}
      <View style={styles.quickRow}>
        <Text style={styles.quick}>{fmtPrice(pick.entryPrice, pick.currency)}</Text>
        {p.change7d != null ? (
          <Text style={[styles.quick, { color: p.change7d >= 0 ? colors.accent : colors.danger }]}>
            7d {fmtPct(p.change7d)}
          </Text>
        ) : null}
        {p.volumeVsAvg != null ? <Text style={styles.quick}>vol {p.volumeVsAvg.toFixed(1)}×</Text> : null}
        {sincePick != null ? (
          <Text style={[styles.quick, { color: sincePick >= 0 ? colors.accent : colors.danger }]}>
            since pick {fmtPct(sincePick * 100)}
          </Text>
        ) : null}
      </View>

      {/* Risk flags */}
      {p.flags.length > 0 ? (
        <View style={styles.flagRow}>
          {p.flags.map((f) => (
            <Badge key={f.key} label={`⚠ ${f.label}`} color={colors.danger} />
          ))}
        </View>
      ) : null}

      {expanded ? <ExpandedBody pick={pick} /> : null}

      <Text style={styles.chevron}>{expanded ? '▲ collapse' : '▼ breakdown'}</Text>
    </Pressable>
  );
}

function ExpandedBody({ pick }: { pick: StoredPick }) {
  const p = pick.payload;
  return (
    <View style={styles.expanded}>
      {/* Group bars with per-factor rows */}
      {WEIGHT_META.map((meta) => {
        const groupFactors = p.factors.filter((f) => f.group === meta.key);
        if (groupFactors.length === 0) return null;
        const gs = p.groupScores[meta.key];
        const color = colors.groups[meta.key] ?? colors.textDim;
        return (
          <View key={meta.key} style={styles.group}>
            <View style={styles.groupHeader}>
              <Text style={[styles.groupTitle, { color }]}>{meta.label}</Text>
              <Text style={styles.groupScore}>{gs == null ? 'no data' : Math.round(gs)}</Text>
            </View>
            {groupFactors.map((f) => (
              <FactorBar key={f.key} label={f.label} detail={f.detail} score={f.score} color={color} />
            ))}
          </View>
        );
      })}

      {p.missing.length > 0 ? (
        <Text style={styles.missing}>
          Partial data — weights renormalized. Missing: {p.missing.join(', ')}
        </Text>
      ) : null}

      {/* Risk flag details */}
      {p.flags.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Risk flags</Text>
          {p.flags.map((f) => (
            <Text key={f.key} style={styles.flagDetail}>
              ⚠ {f.label}: {f.detail} (−{f.penalty})
            </Text>
          ))}
        </View>
      ) : null}

      {/* Key stats */}
      <View style={styles.statsGrid}>
        {p.stats.map((s) => (
          <View key={s.label} style={styles.stat}>
            <Text style={styles.statLabel}>{s.label}</Text>
            <Text style={styles.statValue}>{s.value}</Text>
          </View>
        ))}
      </View>

      {/* Grading */}
      {(pick.r7 != null || pick.r30 != null || pick.rMax != null) ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Forward returns (picked {timeAgo(pick.pickedAt)})</Text>
          <View style={styles.quickRow}>
            {pick.r7 != null ? <Ret label="+7d" v={pick.r7} b={pick.bench7} /> : null}
            {pick.r30 != null ? <Ret label="+30d" v={pick.r30} b={pick.bench30} /> : null}
            {pick.rMax != null ? <Ret label="max" v={pick.rMax} b={null} /> : null}
          </View>
        </View>
      ) : null}

      {p.sentiment ? <Text style={styles.sentiment}>{p.sentiment}</Text> : null}
      {p.nextCatalyst ? <Text style={styles.catalyst}>Catalyst: {p.nextCatalyst}</Text> : null}

      {/* Links out */}
      <View style={styles.linkRow}>
        {p.links.map((l) => (
          <Pressable
            key={l.label}
            style={styles.link}
            onPress={() => {
              void Linking.openURL(l.url).catch(() => undefined);
            }}
          >
            <Text style={styles.linkText}>{l.label} ↗</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Ret({ label, v, b }: { label: string; v: number; b: number | null }) {
  return (
    <Text style={[styles.quick, { color: v >= 0 ? colors.accent : colors.danger }]}>
      {label} {fmtPct(v * 100)}
      {b != null ? <Text style={styles.bench}> (bench {fmtPct(b * 100)})</Text> : null}
    </Text>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'center' },
  rank: { color: colors.textFaint, fontSize: 13, fontWeight: '700', width: 34 },
  title: { flex: 1 },
  symbolRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  symbol: { color: colors.text, fontSize: 18, fontWeight: '800' },
  streak: { fontSize: 12 },
  name: { color: colors.textDim, fontSize: 12 },
  scoreBox: { flexDirection: 'row', alignItems: 'baseline' },
  scoreBig: { fontSize: 26, fontWeight: '800', fontVariant: ['tabular-nums'] },
  scoreCap: { color: colors.textFaint, fontSize: 11, marginLeft: 2 },
  why: { color: colors.textDim, fontSize: 12, marginTop: 8, lineHeight: 17 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  quick: { color: colors.text, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  bench: { color: colors.textFaint, fontSize: 11, fontWeight: '400' },
  flagRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 },
  chevron: { color: colors.textFaint, fontSize: 11, textAlign: 'center', marginTop: 8 },
  expanded: { marginTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md },
  group: { marginBottom: spacing.sm },
  groupHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  groupTitle: { fontSize: 13, fontWeight: '700' },
  groupScore: { color: colors.textDim, fontSize: 12, fontWeight: '600' },
  missing: { color: colors.warn, fontSize: 11, marginBottom: spacing.sm, lineHeight: 15 },
  section: { marginBottom: spacing.sm },
  sectionTitle: { color: colors.text, fontSize: 13, fontWeight: '700', marginBottom: 4 },
  flagDetail: { color: colors.danger, fontSize: 12, marginBottom: 2, lineHeight: 16 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: spacing.sm },
  stat: { width: '33.3%', paddingVertical: 6 },
  statLabel: { color: colors.textFaint, fontSize: 10, textTransform: 'uppercase' },
  statValue: { color: colors.text, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  sentiment: { color: colors.textDim, fontSize: 12, marginBottom: 6, lineHeight: 16 },
  catalyst: { color: colors.info, fontSize: 12, marginBottom: 6, lineHeight: 16 },
  linkRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  link: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  linkText: { color: colors.info, fontSize: 12, fontWeight: '600' },
});
