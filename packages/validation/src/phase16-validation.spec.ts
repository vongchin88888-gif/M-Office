import { describe, expect, it } from 'vitest';
import {
  createEssProfileChangeRequestSchema,
  essDashboardQuerySchema,
  reviewEssProfileChangeRequestSchema,
  updateUserPreferenceSchema,
} from './index';

describe('Phase 16 ESS (M12) Validation Schemas', () => {
  it('validates profile change requests across scalar, DOB, and emergency contact variants', () => {
    expect(
      createEssProfileChangeRequestSchema.safeParse({
        fieldType: 'PERSONAL_PHONE',
        proposedValueEn: '+8562055512345',
        reason: 'Updated personal mobile number',
      }).success,
    ).toBe(true);

    // Invalid DOB format rejected
    expect(
      createEssProfileChangeRequestSchema.safeParse({
        fieldType: 'DATE_OF_BIRTH',
        proposedValueEn: '15/03/1995',
        reason: 'Fix birth date typo',
      }).success,
    ).toBe(false);

    // Emergency contact missing structured payload rejected
    expect(
      createEssProfileChangeRequestSchema.safeParse({
        fieldType: 'EMERGENCY_CONTACT',
        reason: 'Add sibling emergency contact',
      }).success,
    ).toBe(false);

    // Valid emergency contact accepted
    expect(
      createEssProfileChangeRequestSchema.safeParse({
        fieldType: 'EMERGENCY_CONTACT',
        proposedContact: {
          contactName: 'Khamla Vong',
          relationshipLo: 'ອ້າຍ',
          relationshipEn: 'Brother',
          phone: '+8562055598765',
          isEmergency: true,
        },
        reason: 'Add primary emergency contact',
      }).success,
    ).toBe(true);
  });

  it('validates HR review, user preferences, and ESS dashboard query schemas', () => {
    expect(
      reviewEssProfileChangeRequestSchema.safeParse({
        decision: 'APPROVED',
        reviewNote: 'Verified supporting civil registry document',
      }).success,
    ).toBe(true);

    expect(
      updateUserPreferenceSchema.safeParse({
        preferredLocale: 'lo',
        preferredTheme: 'dark',
        emailNotifications: false,
      }).success,
    ).toBe(true);

    const parsed = essDashboardQuerySchema.parse({});
    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(20);
    expect(parsed.sortBy).toBe('dateLocal');
  });
});
