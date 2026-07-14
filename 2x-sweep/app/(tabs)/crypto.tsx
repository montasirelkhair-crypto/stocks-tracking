import React from 'react';
import { ResultsList } from '../../src/components/ResultsList';
import { Screen } from '../../src/components/Screen';
import { useSweep } from '../../src/store/sweep';

export default function CryptoScreen() {
  const { latest, refreshing, refreshGrades } = useSweep();
  return (
    <Screen>
      <ResultsList
        title="Top 10 Crypto"
        asset="crypto"
        picks={latest?.crypto ?? []}
        sweptAt={latest?.sweep.finishedAt ?? null}
        warnings={latest?.sweep.warnings ?? []}
        fearGreed={latest?.sweep.fearGreed ?? null}
        refreshing={refreshing}
        onRefresh={() => {
          void refreshGrades();
        }}
      />
    </Screen>
  );
}
