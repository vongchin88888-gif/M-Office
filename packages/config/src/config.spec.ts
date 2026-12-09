import { describe, expect, it } from 'vitest';
import { enDictionary, formatVientianeTimestamp, loDictionary, MODULE_REGISTRY } from './index';

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, val]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return collectKeys(val as Record<string, unknown>, path);
    }
    return [path];
  });
}

describe('@moffice/config i18n and registry', () => {
  it('maintains 100% translation key parity between lo and en dictionaries', () => {
    const loKeys = collectKeys(loDictionary as unknown as Record<string, unknown>).sort();
    const enKeys = collectKeys(enDictionary as unknown as Record<string, unknown>).sort();
    expect(loKeys).toEqual(enKeys);
  });

  it('registers all 15 modules M01..M15', () => {
    expect(MODULE_REGISTRY).toHaveLength(15);
    expect(MODULE_REGISTRY.map((m) => m.code)).toEqual([
      'M01',
      'M02',
      'M03',
      'M04',
      'M05',
      'M06',
      'M07',
      'M08',
      'M09',
      'M10',
      'M11',
      'M12',
      'M13',
      'M14',
      'M15',
    ]);
  });

  it('formats UTC timestamp in Asia/Vientiane (+7h)', () => {
    const formatted = formatVientianeTimestamp('2026-11-26T00:05:00.000Z', 'en');
    expect(formatted).toContain('07:05:00');
  });
});
