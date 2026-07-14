import { create } from 'zustand';
import { DEFAULT_SETTINGS } from '../constants/config';
import { kvGetJson, kvSetJson } from '../lib/db';
import type { Settings, WeightGroupKey } from '../types';

const KV_KEY = 'settings_v1';

interface SettingsStore {
  settings: Settings;
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setMcapFloor: (usd: number) => void;
  setDeepCount: (n: number) => void;
  setWeight: (group: WeightGroupKey, value: number) => void;
  resetWeights: () => void;
  setWatchlist: (symbols: string[]) => void;
  setCryptopanicToken: (token: string) => void;
}

function persist(settings: Settings): void {
  void kvSetJson(KV_KEY, settings).catch(() => undefined);
}

export const useSettings = create<SettingsStore>()((set, get) => ({
  settings: DEFAULT_SETTINGS,
  hydrated: false,

  hydrate: async () => {
    const stored = await kvGetJson<Partial<Settings>>(KV_KEY);
    if (stored) {
      set({
        settings: {
          ...DEFAULT_SETTINGS,
          ...stored,
          weights: { ...DEFAULT_SETTINGS.weights, ...(stored.weights ?? {}) },
        },
        hydrated: true,
      });
    } else {
      set({ hydrated: true });
    }
  },

  setMcapFloor: (usd) => {
    const settings = { ...get().settings, mcapFloorUsd: Math.max(0, usd) };
    set({ settings });
    persist(settings);
  },

  setDeepCount: (n) => {
    const settings = { ...get().settings, deepScorePerPipeline: Math.round(n) };
    set({ settings });
    persist(settings);
  },

  setWeight: (group, value) => {
    const cur = get().settings;
    const settings = {
      ...cur,
      weights: { ...cur.weights, [group]: Math.max(0, Math.min(60, value)) },
    };
    set({ settings });
    persist(settings);
  },

  resetWeights: () => {
    const settings = { ...get().settings, weights: { ...DEFAULT_SETTINGS.weights } };
    set({ settings });
    persist(settings);
  },

  setWatchlist: (symbols) => {
    const clean = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter((s) => s.length > 0))];
    const settings = { ...get().settings, watchlist: clean };
    set({ settings });
    persist(settings);
  },

  setCryptopanicToken: (token) => {
    const settings = { ...get().settings, cryptopanicToken: token.trim() };
    set({ settings });
    persist(settings);
  },
}));
