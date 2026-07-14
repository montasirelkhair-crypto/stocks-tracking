import React, { useEffect, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Disclaimer } from '../../src/components/Disclaimer';
import { ProgressBar } from '../../src/components/ProgressBar';
import { fmtDuration, timeAgo } from '../../src/lib/format';
import { Screen } from '../../src/components/Screen';
import { useSweep } from '../../src/store/sweep';
import { colors, radii, spacing } from '../../src/theme';
import type { LogEntry } from '../../src/types';

export default function SweepScreen() {
  const { status, progress, etaSeconds, log, warnings, latest, error, run } = useSweep();
  const running = status === 'running';

  return (
    <Screen>
      <View style={styles.header}>
        <Text style={styles.title}>2X Sweep</Text>
        <Text style={styles.subtitle}>momentum research · crypto + stocks</Text>
      </View>

      {latest?.sweep.fearGreed ? (
        <View style={styles.fngChip}>
          <Text style={styles.fngText}>
            Crypto Fear & Greed: {latest.sweep.fearGreed.value} · {latest.sweep.fearGreed.label}
          </Text>
        </View>
      ) : null}

      <Pressable
        style={[styles.runButton, running && styles.runButtonDisabled]}
        disabled={running}
        onPress={() => {
          void run();
        }}
      >
        <Text style={styles.runText}>{running ? 'Sweeping…' : '⚡ Run Sweep'}</Text>
      </Pressable>

      {running || log.length > 0 ? (
        <View style={styles.progressBlock}>
          <ProgressBar progress={progress} />
          <View style={styles.progressMeta}>
            <Text style={styles.progressPct}>{Math.round(progress * 100)}%</Text>
            {running && etaSeconds != null ? (
              <Text style={styles.progressEta}>~{fmtDuration(etaSeconds)} left</Text>
            ) : null}
            {status === 'interrupted' ? (
              <Text style={styles.interrupted}>interrupted — run again (cache resumes fast)</Text>
            ) : null}
            {status === 'error' && error ? (
              <Text style={styles.errorText} numberOfLines={1}>
                failed: {error}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}

      <LogView log={log} />

      <View style={styles.footer}>
        {latest ? (
          <Text style={styles.lastSweep}>
            Last sweep {timeAgo(latest.sweep.finishedAt)} · {latest.crypto.length} crypto +{' '}
            {latest.stocks.length} stock picks
            {warnings.length > 0 ? ` · ⚠ ${warnings.length} degraded` : ''}
          </Text>
        ) : (
          <Text style={styles.lastSweep}>No sweeps yet — results land in the Crypto & Stocks tabs.</Text>
        )}
        <Disclaimer />
      </View>
    </Screen>
  );
}

function LogView({ log }: { log: LogEntry[] }) {
  const ref = useRef<ScrollView>(null);
  useEffect(() => {
    if (log.length > 0) ref.current?.scrollToEnd({ animated: true });
  }, [log.length]);

  if (log.length === 0) {
    return (
      <View style={[styles.logBox, styles.logEmpty]}>
        <Text style={styles.logEmptyText}>
          Live progress appears here: each source logs as it runs, failures are flagged and the
          sweep continues.
        </Text>
      </View>
    );
  }

  return (
    <ScrollView ref={ref} style={styles.logBox} contentContainerStyle={styles.logContent}>
      {log.map((entry, i) => (
        <Text key={i} style={[styles.logLine, { color: logColor(entry.level) }]}>
          {entry.source ? `[${entry.source}] ` : ''}
          {entry.message}
        </Text>
      ))}
    </ScrollView>
  );
}

function logColor(level: LogEntry['level']): string {
  switch (level) {
    case 'success':
      return colors.accent;
    case 'warn':
      return colors.warn;
    case 'error':
      return colors.danger;
    default:
      return colors.textDim;
  }
}

const styles = StyleSheet.create({
  header: { paddingTop: spacing.sm, marginBottom: spacing.md },
  title: { color: colors.text, fontSize: 28, fontWeight: '900' },
  subtitle: { color: colors.textFaint, fontSize: 13, marginTop: 2 },
  fngChip: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: spacing.md,
    alignSelf: 'flex-start',
  },
  fngText: { color: colors.textDim, fontSize: 12, fontWeight: '600' },
  runButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.lg,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  runButtonDisabled: { backgroundColor: colors.accentDark },
  runText: { color: '#04170B', fontSize: 17, fontWeight: '800' },
  progressBlock: { marginBottom: spacing.md },
  progressMeta: { flexDirection: 'row', gap: 12, marginTop: 6, alignItems: 'center' },
  progressPct: { color: colors.text, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  progressEta: { color: colors.textFaint, fontSize: 12 },
  interrupted: { color: colors.warn, fontSize: 12, flex: 1 },
  errorText: { color: colors.danger, fontSize: 12, flex: 1 },
  logBox: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  logContent: { padding: spacing.sm },
  logLine: { fontSize: 11, lineHeight: 17, fontFamily: 'Menlo' },
  logEmpty: { alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  logEmptyText: { color: colors.textFaint, fontSize: 12, textAlign: 'center', lineHeight: 18 },
  footer: { paddingTop: spacing.sm },
  lastSweep: { color: colors.textFaint, fontSize: 12, textAlign: 'center' },
});
