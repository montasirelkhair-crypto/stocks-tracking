import { create } from 'zustand';
import { runSweepEngine } from '../sweep/engine';
import { getLatestSweep, updateForwardReturns, type LoadedSweep } from '../storage/sweeps';
import type { LogEntry, LogLevel, SweepStatus, SweepWarning } from '../types';
import { useSettings } from './settings';

const MAX_LOG = 250;

interface SweepStore {
  status: SweepStatus;
  progress: number;
  etaSeconds: number | null;
  log: LogEntry[];
  warnings: SweepWarning[];
  /** Latest persisted sweep (results tabs render from this). */
  latest: LoadedSweep | null;
  refreshing: boolean;
  error: string | null;

  hydrate: () => Promise<void>;
  run: () => Promise<void>;
  /** Pull-to-refresh: re-grade forward returns + reload latest sweep. */
  refreshGrades: () => Promise<void>;
  reloadLatest: () => Promise<void>;
}

export const useSweep = create<SweepStore>()((set, get) => ({
  status: 'idle',
  progress: 0,
  etaSeconds: null,
  log: [],
  warnings: [],
  latest: null,
  refreshing: false,
  error: null,

  hydrate: async () => {
    try {
      const latest = await getLatestSweep();
      if (latest) set({ latest, warnings: latest.sweep.warnings });
    } catch {
      // first boot / empty DB
    }
  },

  run: async () => {
    if (get().status === 'running') return;
    const settings = useSettings.getState().settings;
    set({ status: 'running', progress: 0, etaSeconds: null, log: [], warnings: [], error: null });

    const pushLog = (level: LogLevel, message: string, source?: string) => {
      set((s) => {
        const entry: LogEntry = { at: Date.now(), level, message, ...(source ? { source } : {}) };
        const log = [...s.log, entry];
        return { log: log.length > MAX_LOG ? log.slice(log.length - MAX_LOG) : log };
      });
    };

    const outcome = await runSweepEngine(settings, {
      onLog: pushLog,
      onProgress: (progress, etaSeconds) => set({ progress, etaSeconds }),
      onWarning: (w) =>
        set((s) => ({
          warnings: s.warnings.some((x) => x.source === w.source && x.message === w.message)
            ? s.warnings
            : [...s.warnings, w],
        })),
    });

    if (outcome.status === 'done') {
      const latest = await getLatestSweep().catch(() => null);
      set({
        status: 'done',
        progress: 1,
        etaSeconds: null,
        ...(latest ? { latest, warnings: latest.sweep.warnings } : {}),
      });
    } else {
      set({
        status: outcome.status,
        etaSeconds: null,
        error: outcome.error ?? null,
      });
    }
  },

  refreshGrades: async () => {
    if (get().refreshing) return;
    set({ refreshing: true });
    try {
      await updateForwardReturns({});
      const latest = await getLatestSweep();
      if (latest) set({ latest });
    } catch {
      // network hiccup — keep old data
    } finally {
      set({ refreshing: false });
    }
  },

  reloadLatest: async () => {
    const latest = await getLatestSweep().catch(() => null);
    if (latest) set({ latest });
  },
}));
