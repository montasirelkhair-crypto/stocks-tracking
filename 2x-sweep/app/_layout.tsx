import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HTTP_DEFAULTS } from '../src/constants/config';
import { pruneCache } from '../src/lib/cache';
import { getDb } from '../src/lib/db';
import { updateForwardReturns } from '../src/storage/sweeps';
import { usePerformance } from '../src/store/performance';
import { useSettings } from '../src/store/settings';
import { useSweep } from '../src/store/sweep';
import { colors } from '../src/theme';

export default function RootLayout() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await getDb();
        await pruneCache(6 * HTTP_DEFAULTS.cacheTtlMs);
        await useSettings.getState().hydrate();
        await useSweep.getState().hydrate();
        await usePerformance.getState().load();
      } catch {
        // App still boots; sweeps will surface any persistent DB problem.
      }
      if (!cancelled) setReady(true);

      // Self-grading on every app open: refresh forward returns quietly.
      try {
        const updated = await updateForwardReturns({});
        if (updated > 0 && !cancelled) {
          await useSweep.getState().reloadLatest();
          await usePerformance.getState().load();
        }
      } catch {
        // offline — grades refresh next time
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return (
      <View style={styles.splash}>
        <Text style={styles.logo}>2X SWEEP</Text>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  logo: { color: colors.accent, fontSize: 24, fontWeight: '900', letterSpacing: 4 },
});
