import type { LogLevel, Settings } from '../types';

/** Shared context threaded through both pipelines. */
export interface PipelineContext {
  settings: Settings;
  signal: AbortSignal;
  log: (level: LogLevel, message: string, source?: string) => void;
  /** Records a warning badge for a degraded source (and logs it). */
  warn: (source: string, message: string) => void;
  /** Progress within this pipeline, 0..1. */
  progress: (fraction: number) => void;
}
