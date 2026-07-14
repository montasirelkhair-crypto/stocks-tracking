import React from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { timeAgo } from '../lib/format';
import { colors, spacing } from '../theme';
import type { AssetClass, FearGreed, StoredPick, SweepWarning } from '../types';
import { Disclaimer } from './Disclaimer';
import { PickCard } from './PickCard';
import { WarningsBanner } from './WarningsBanner';

/** Shared Top-10 list for the Crypto and Stocks tabs. Pull-to-refresh
 * re-grades forward returns and refreshes displayed prices. */
export function ResultsList({
  title,
  asset,
  picks,
  sweptAt,
  warnings,
  fearGreed,
  refreshing,
  onRefresh,
}: {
  title: string;
  asset: AssetClass;
  picks: StoredPick[];
  sweptAt: number | null;
  warnings: SweepWarning[];
  fearGreed: FearGreed | null;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const relevantWarnings = warnings.filter((w) =>
    asset === 'crypto'
      ? !['stocktwits', 'finviz', 'news', 'stocks'].includes(w.source)
      : !['coingecko', 'binance', 'cryptopanic', 'feargreed', 'crypto'].includes(w.source),
  );

  return (
    <FlatList
      data={picks}
      keyExtractor={(p) => p.id}
      renderItem={({ item }) => <PickCard pick={item} />}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={colors.textDim}
        />
      }
      ListHeaderComponent={
        <View style={styles.header}>
          <Text style={styles.title}>{title}</Text>
          <View style={styles.metaRow}>
            {sweptAt != null ? <Text style={styles.meta}>swept {timeAgo(sweptAt)}</Text> : null}
            {asset === 'crypto' && fearGreed ? (
              <Text style={styles.meta}>
                · F&G {fearGreed.value} ({fearGreed.label})
              </Text>
            ) : null}
          </View>
          <WarningsBanner warnings={relevantWarnings} />
        </View>
      }
      ListEmptyComponent={
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>No picks yet</Text>
          <Text style={styles.emptyText}>Run a sweep from the Sweep tab to populate this list.</Text>
        </View>
      }
      ListFooterComponent={<Disclaimer />}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    />
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: spacing.xl },
  header: { paddingTop: spacing.sm, paddingBottom: spacing.xs },
  title: { color: colors.text, fontSize: 24, fontWeight: '800' },
  metaRow: { flexDirection: 'row', gap: 6, marginTop: 4, marginBottom: spacing.md },
  meta: { color: colors.textFaint, fontSize: 12 },
  empty: { alignItems: 'center', paddingVertical: 60 },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '700', marginBottom: 6 },
  emptyText: { color: colors.textDim, fontSize: 13, textAlign: 'center' },
});
