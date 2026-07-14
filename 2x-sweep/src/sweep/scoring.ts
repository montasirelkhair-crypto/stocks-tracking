import { clamp } from '../lib/math';
import type {
  FactorScore,
  RiskFlag,
  WeightGroupKey,
  Weights,
} from '../types';

export function factor(
  key: string,
  label: string,
  group: WeightGroupKey,
  score: number | null,
  detail: string,
  weightInGroup = 1,
): FactorScore {
  return {
    key,
    label,
    group,
    score: score == null ? null : clamp(Math.round(score), 0, 100),
    detail,
    weightInGroup,
  };
}

/** The penalty group is a single factor: 100 minus the sum of flag penalties.
 * Flags therefore both display AND subtract from the total score. */
export function penaltyFactor(flags: RiskFlag[]): FactorScore {
  const totalPenalty = flags.reduce((acc, f) => acc + f.penalty, 0);
  const detail =
    flags.length === 0
      ? 'No risk flags'
      : flags.map((f) => `${f.label} (−${f.penalty})`).join(', ');
  return factor('penalty', 'Risk penalties', 'penalty', clamp(100 - totalPenalty, 0, 100), detail);
}

export interface CombinedScore {
  total: number;
  groupScores: Partial<Record<WeightGroupKey, number | null>>;
  /** Labels of factors with no data. Their weight was renormalized away. */
  missing: string[];
}

/**
 * Explainable 0-100 score with missing-data renormalization:
 * - inside a group, null factors are dropped and sibling weights rescale;
 * - a group with no data at all is dropped and the remaining group weights
 *   rescale to keep totals comparable.
 */
export function combineScore(factors: FactorScore[], weights: Weights): CombinedScore {
  const groups: WeightGroupKey[] = [
    'momentum',
    'volume',
    'social',
    'catalyst',
    'plausibility',
    'penalty',
  ];
  const groupScores: Partial<Record<WeightGroupKey, number | null>> = {};
  const missing: string[] = [];

  for (const g of groups) {
    const inGroup = factors.filter((f) => f.group === g);
    if (inGroup.length === 0) {
      groupScores[g] = null;
      continue;
    }
    let wSum = 0;
    let acc = 0;
    for (const f of inGroup) {
      if (f.score == null) {
        missing.push(f.label);
        continue;
      }
      wSum += f.weightInGroup;
      acc += f.score * f.weightInGroup;
    }
    groupScores[g] = wSum > 0 ? acc / wSum : null;
  }

  let totalW = 0;
  let total = 0;
  for (const g of groups) {
    const gs = groupScores[g];
    if (gs == null) continue;
    const w = Math.max(0, weights[g]);
    totalW += w;
    total += gs * w;
  }

  return {
    total: totalW > 0 ? clamp(Math.round((total / totalW) * 10) / 10, 0, 100) : 0,
    groupScores,
    missing,
  };
}

/** One-line "why this surfaced": top source layer + two strongest factors. */
export function buildWhy(
  sourceTags: string[],
  factors: FactorScore[],
): string {
  const tagLabel: Record<string, string> = {
    trending: 'trending',
    gainer: 'a top gainer',
    anomaly: 'a volume anomaly',
    social: 'social buzz',
    watchlist: 'your watchlist',
  };
  const primaryTag = sourceTags.find((t) => t in tagLabel) ?? sourceTags[0] ?? 'the funnel';
  const best = factors
    .filter((f) => f.score != null && f.group !== 'penalty')
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 2);
  const parts = best.map((f) => f.detail).filter((d) => d.length > 0);
  const surfaced = `Surfaced via ${tagLabel[primaryTag] ?? primaryTag}`;
  return parts.length > 0 ? `${surfaced} — ${parts.join('; ')}.` : `${surfaced}.`;
}
