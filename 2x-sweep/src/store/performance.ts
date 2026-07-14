import { create } from 'zustand';
import { getPerformance, updateForwardReturns } from '../storage/sweeps';
import type { AssetClass, PerfBucket, StoredPick } from '../types';

interface PerfStore {
  buckets: Record<AssetClass, PerfBucket> | null;
  rows: StoredPick[];
  loading: boolean;
  /** Load aggregates from SQLite (no network). */
  load: () => Promise<void>;
  /** Pull-to-refresh: re-grade forward returns, then reload. */
  refresh: () => Promise<void>;
}

export const usePerformance = create<PerfStore>()((set, get) => ({
  buckets: null,
  rows: [],
  loading: false,

  load: async () => {
    try {
      const { buckets, rows } = await getPerformance();
      set({ buckets, rows });
    } catch {
      // empty DB on first boot
    }
  },

  refresh: async () => {
    if (get().loading) return;
    set({ loading: true });
    try {
      await updateForwardReturns({});
    } catch {
      // offline — show stored grades
    }
    try {
      const { buckets, rows } = await getPerformance();
      set({ buckets, rows });
    } finally {
      set({ loading: false });
    }
  },
}));
