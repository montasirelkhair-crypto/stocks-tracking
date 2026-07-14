import React, { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Disclaimer } from '../../src/components/Disclaimer';
import { Screen } from '../../src/components/Screen';
import { FUNNEL, WEIGHT_META } from '../../src/constants/config';
import { cacheStats, clearCache } from '../../src/lib/cache';
import { fmtCompact } from '../../src/lib/format';
import { deleteAllHistory } from '../../src/storage/sweeps';
import { usePerformance } from '../../src/store/performance';
import { useSettings } from '../../src/store/settings';
import { useSweep } from '../../src/store/sweep';
import { colors, radii, spacing } from '../../src/theme';

export default function SettingsScreen() {
  const {
    settings,
    setMcapFloor,
    setDeepCount,
    setWeight,
    resetWeights,
    setWatchlist,
    setCryptopanicToken,
  } = useSettings();

  const [mcapText, setMcapText] = useState(String(settings.mcapFloorUsd / 1e6));
  const [deepText, setDeepText] = useState(String(settings.deepScorePerPipeline));
  const [watchText, setWatchText] = useState(settings.watchlist.join(', '));
  const [tokenText, setTokenText] = useState(settings.cryptopanicToken);
  const [cacheInfo, setCacheInfo] = useState<string | null>(null);

  const weightSum = WEIGHT_META.reduce((acc, m) => acc + settings.weights[m.key], 0);

  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Settings</Text>

        <Section title="Candidate funnel">
          <Field label="Market-cap floor ($M)">
            <TextInput
              style={styles.input}
              value={mcapText}
              onChangeText={setMcapText}
              onEndEditing={() => {
                const v = parseFloat(mcapText);
                if (Number.isFinite(v) && v >= 0) setMcapFloor(v * 1e6);
                else setMcapText(String(settings.mcapFloorUsd / 1e6));
              }}
              keyboardType="decimal-pad"
              placeholderTextColor={colors.textFaint}
            />
          </Field>
          <Field label={`Deep-scored per pipeline (${FUNNEL.minDeepScore}–${FUNNEL.maxDeepScore})`}>
            <TextInput
              style={styles.input}
              value={deepText}
              onChangeText={setDeepText}
              onEndEditing={() => {
                const v = parseInt(deepText, 10);
                if (Number.isFinite(v)) {
                  const clamped = Math.min(FUNNEL.maxDeepScore, Math.max(FUNNEL.minDeepScore, v));
                  setDeepCount(clamped);
                  setDeepText(String(clamped));
                } else {
                  setDeepText(String(settings.deepScorePerPipeline));
                }
              }}
              keyboardType="number-pad"
              placeholderTextColor={colors.textFaint}
            />
          </Field>
          <Text style={styles.hint}>
            Stablecoins and wrapped/staked tokens are always excluded. Candidates come only from
            trending / gainer / anomaly / social layers plus your watchlist — never a full-market scan.
          </Text>
        </Section>

        <Section title={`Score weights (sum ${weightSum} — normalized at scoring time)`}>
          {WEIGHT_META.map((meta) => (
            <View key={meta.key} style={styles.weightRow}>
              <View style={styles.weightInfo}>
                <Text style={styles.weightLabel}>{meta.label}</Text>
                <Text style={styles.weightDesc}>{meta.desc}</Text>
              </View>
              <View style={styles.stepper}>
                <Pressable
                  style={styles.stepBtn}
                  onPress={() => setWeight(meta.key, settings.weights[meta.key] - 5)}
                >
                  <Text style={styles.stepText}>−</Text>
                </Pressable>
                <Text style={styles.weightValue}>{settings.weights[meta.key]}</Text>
                <Pressable
                  style={styles.stepBtn}
                  onPress={() => setWeight(meta.key, settings.weights[meta.key] + 5)}
                >
                  <Text style={styles.stepText}>+</Text>
                </Pressable>
              </View>
            </View>
          ))}
          <Pressable style={styles.smallBtn} onPress={resetWeights}>
            <Text style={styles.smallBtnText}>Reset to defaults</Text>
          </Pressable>
        </Section>

        <Section title="Stock watchlist">
          <TextInput
            style={[styles.input, styles.multiline]}
            value={watchText}
            onChangeText={setWatchText}
            onEndEditing={() => setWatchlist(watchText.split(/[,\s]+/))}
            multiline
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder="TSLA, NVDA, RR.L…"
            placeholderTextColor={colors.textFaint}
          />
          <Text style={styles.hint}>
            Comma-separated. LSE tickers use Yahoo's .L suffix (e.g. RR.L, OCDO.L).
          </Text>
        </Section>

        <Section title="CryptoPanic token (optional)">
          <TextInput
            style={styles.input}
            value={tokenText}
            onChangeText={setTokenText}
            onEndEditing={() => setCryptopanicToken(tokenText)}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="paste free API token"
            placeholderTextColor={colors.textFaint}
          />
          <Text style={styles.hint}>
            Free at cryptopanic.com/developers/api. Without a token, headline sentiment is skipped
            with a warning badge.
          </Text>
        </Section>

        <Section title="Storage">
          <Pressable
            style={styles.smallBtn}
            onPress={() => {
              void (async () => {
                const s = await cacheStats();
                setCacheInfo(`${s.entries} cached responses · ${fmtCompact(s.bytes)}B`);
              })();
            }}
          >
            <Text style={styles.smallBtnText}>Show cache size</Text>
          </Pressable>
          {cacheInfo ? <Text style={styles.hint}>{cacheInfo}</Text> : null}
          <Pressable
            style={styles.smallBtn}
            onPress={() => {
              void clearCache().then(() => setCacheInfo('Cache cleared'));
            }}
          >
            <Text style={styles.smallBtnText}>Clear response cache (30-min TTL)</Text>
          </Pressable>
          <Pressable
            style={[styles.smallBtn, styles.dangerBtn]}
            onPress={() => {
              Alert.alert(
                'Delete all sweep history?',
                'Past picks and their forward-return grades will be lost. This cannot be undone.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Delete',
                    style: 'destructive',
                    onPress: () => {
                      void deleteAllHistory().then(async () => {
                        useSweep.setState({ latest: null, warnings: [] });
                        await usePerformance.getState().load();
                      });
                    },
                  },
                ],
              );
            }}
          >
            <Text style={[styles.smallBtnText, { color: colors.danger }]}>
              Delete all sweep history
            </Text>
          </Pressable>
        </Section>

        <Disclaimer />
      </ScrollView>
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 24, fontWeight: '800', paddingTop: spacing.sm, marginBottom: spacing.md },
  section: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  sectionTitle: { color: colors.text, fontSize: 14, fontWeight: '800', marginBottom: spacing.sm },
  field: { marginBottom: spacing.sm },
  fieldLabel: { color: colors.textDim, fontSize: 12, marginBottom: 4 },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
  },
  multiline: { minHeight: 70, textAlignVertical: 'top' },
  hint: { color: colors.textFaint, fontSize: 11, marginTop: 6, lineHeight: 15 },
  weightRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  weightInfo: { flex: 1, paddingRight: 8 },
  weightLabel: { color: colors.text, fontSize: 13, fontWeight: '600' },
  weightDesc: { color: colors.textFaint, fontSize: 10, marginTop: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { color: colors.text, fontSize: 16, fontWeight: '700' },
  weightValue: { color: colors.accent, fontSize: 14, fontWeight: '800', width: 26, textAlign: 'center', fontVariant: ['tabular-nums'] },
  smallBtn: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    paddingVertical: 9,
    alignItems: 'center',
    marginTop: 8,
  },
  dangerBtn: { backgroundColor: `${colors.danger}14` },
  smallBtnText: { color: colors.info, fontSize: 13, fontWeight: '600' },
});
