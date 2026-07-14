import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing } from '../theme';
import type { SweepWarning } from '../types';

/** Collapsible "N sources degraded" banner shown on results screens. */
export function WarningsBanner({ warnings }: { warnings: SweepWarning[] }) {
  const [open, setOpen] = useState(false);
  if (warnings.length === 0) return null;
  return (
    <Pressable style={styles.banner} onPress={() => setOpen((o) => !o)}>
      <Text style={styles.title}>
        ⚠ {warnings.length} source{warnings.length > 1 ? 's' : ''} degraded this sweep{' '}
        {open ? '▲' : '▼'}
      </Text>
      {open ? (
        <View style={styles.list}>
          {warnings.map((w, i) => (
            <Text key={`${w.source}-${i}`} style={styles.item}>
              • {w.source}: {w.message}
            </Text>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: `${colors.warn}14`,
    borderColor: `${colors.warn}55`,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.sm,
    marginBottom: spacing.md,
  },
  title: { color: colors.warn, fontSize: 12, fontWeight: '600' },
  list: { marginTop: 6 },
  item: { color: colors.textDim, fontSize: 11, lineHeight: 16 },
});
