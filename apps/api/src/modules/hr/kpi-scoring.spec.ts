import { describe, expect, it } from 'vitest';
import { computeWeightedKpiScore, resolveKpiRatingBand } from './kpi-scoring.util';

describe('kpi-scoring.util', () => {
  it('computes weighted score accurately across metrics', () => {
    const score = computeWeightedKpiScore([
      { weightPct: 40, score: 90 },
      { weightPct: 20, score: 80 },
      { weightPct: 20, score: 85 },
      { weightPct: 20, score: 95 },
    ]);
    // (3600 + 1600 + 1700 + 1900) / 100 = 88
    expect(score).toBe(88);
    expect(resolveKpiRatingBand(score)).toBe('STRONG_B');
  });

  it('normalizes safely when evaluated metrics sum below 100% or contain nulls', () => {
    expect(
      computeWeightedKpiScore([
        { weightPct: 40, score: 100 },
        { weightPct: 20, score: 70 },
        { weightPct: 40, score: null },
      ]),
    ).toBe(90);
    expect(resolveKpiRatingBand(90)).toBe('EXCEEDS_A');
  });

  it('handles empty or unscored metric lists safely without NaN', () => {
    expect(computeWeightedKpiScore([])).toBeNull();
    expect(computeWeightedKpiScore([{ weightPct: 50, score: null }])).toBeNull();
    expect(resolveKpiRatingBand(null)).toBeNull();
  });

  it('assigns exact rating bands at boundary thresholds', () => {
    expect(resolveKpiRatingBand(95)).toBe('EXCEEDS_A');
    expect(resolveKpiRatingBand(80)).toBe('STRONG_B');
    expect(resolveKpiRatingBand(70)).toBe('MEETS_C');
    expect(resolveKpiRatingBand(55)).toBe('NEEDS_IMPROVEMENT_D');
    expect(resolveKpiRatingBand(42)).toBe('UNSATISFACTORY_E');
  });
});
