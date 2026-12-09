export interface WeightedKpiItemInput {
  weightPct: number;
  score: number | null;
}

export function computeWeightedKpiScore(items: WeightedKpiItemInput[]): number | null {
  let weightedSum = 0;
  let totalWeight = 0;

  for (const item of items) {
    if (item.score === null || item.score === undefined || !Number.isFinite(item.score)) {
      continue;
    }
    if (!Number.isFinite(item.weightPct) || item.weightPct <= 0) {
      continue;
    }
    weightedSum += item.score * item.weightPct;
    totalWeight += item.weightPct;
  }

  if (totalWeight <= 0) return null;
  return Number((weightedSum / totalWeight).toFixed(2));
}

export function resolveKpiRatingBand(score: number | null): string | null {
  if (score === null || !Number.isFinite(score)) return null;
  if (score >= 90) return 'EXCEEDS_A';
  if (score >= 80) return 'STRONG_B';
  if (score >= 70) return 'MEETS_C';
  if (score >= 55) return 'NEEDS_IMPROVEMENT_D';
  return 'UNSATISFACTORY_E';
}
