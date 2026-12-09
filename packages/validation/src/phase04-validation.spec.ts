import { describe, expect, it } from 'vitest';
import {
  confirmStorageUploadSchema,
  globalSearchQuerySchema,
  moduleCodeSchema,
  widgetPreferencesSchema,
} from './index';

describe('Phase 04 validation schemas', () => {
  it('validates module codes and global search query', () => {
    expect(moduleCodeSchema.parse('M15')).toBe('M15');
    expect(() => moduleCodeSchema.parse('M99')).toThrow();

    const parsedSearch = globalSearchQuerySchema.parse({ q: '  DEPT_01  ' });
    expect(parsedSearch).toEqual({ q: 'DEPT_01', limit: 12 });
    expect(() => globalSearchQuerySchema.parse({ q: '   ' })).toThrow();
  });

  it('validates widget preferences and storage confirmation SHA-256', () => {
    const prefs = widgetPreferencesSchema.parse({
      hiddenWidgetIds: ['chart-heatmap'],
      compactDensity: true,
    });
    expect(prefs.hiddenWidgetIds).toEqual(['chart-heatmap']);
    expect(prefs.widgetOrder).toEqual([]);
    expect(prefs.compactDensity).toBe(true);

    const sha = 'a'.repeat(64);
    expect(confirmStorageUploadSchema.parse({ sha256: sha })).toEqual({ sha256: sha });
    expect(() => confirmStorageUploadSchema.parse({ sha256: 'invalid-hash' })).toThrow();
  });
});
