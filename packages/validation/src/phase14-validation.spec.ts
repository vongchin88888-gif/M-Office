import { describe, expect, it } from 'vitest';
import {
  addMeetingActionItemSchema,
  cancelMeetingBookingSchema,
  createMeetingBookingSchema,
  createMeetingRoomSchema,
  respondMeetingRsvpSchema,
  updateMeetingBookingSchema,
  upsertMeetingMinutesSchema,
} from './index';

describe('Phase 14 Meeting and Room Booking (M10) Validation Schemas', () => {
  it('validates room creation and rejects invalid meeting time windows or excessive recurrences', () => {
    const room = createMeetingRoomSchema.parse({
      roomCode: 'RM-EXEC-01',
      nameLo: 'ຫ້ອງປະຊຸມຜູ້ບໍລິຫານ',
      nameEn: 'Executive Room',
      locationLo: 'ຊັ້ນ 3',
      locationEn: 'Floor 3',
      capacity: 14,
      equipment: ['PROJECTOR', 'VIDEO_CONF'],
      requiresApproval: true,
    });
    expect(room.capacity).toBe(14);
    expect(room.requiresApproval).toBe(true);

    expect(() =>
      createMeetingBookingSchema.parse({
        roomId: '11111111-1111-4111-8111-111111111111',
        titleLo: 'ປະຊຸມປະຈຳອາທິດ',
        titleEn: 'Weekly Sync',
        dateLocal: '2026-12-01',
        startTimeLocal: '14:00',
        endTimeLocal: '13:00',
      }),
    ).toThrow();

    expect(() =>
      createMeetingBookingSchema.parse({
        roomId: '11111111-1111-4111-8111-111111111111',
        titleLo: 'ປະຊຸມປະຈຳອາທິດ',
        titleEn: 'Weekly Sync',
        dateLocal: '2026-12-01',
        startTimeLocal: '09:00',
        endTimeLocal: '10:00',
        recurrenceRule: 'WEEKLY',
        recurrenceCount: 100,
      }),
    ).toThrow();
  });

  it('validates booking edits, recurrence exception scopes, RSVP, minutes, and action items', () => {
    const patch = updateMeetingBookingSchema.parse({
      scope: 'THIS_ONLY',
      dateLocal: '2026-12-02',
      startTimeLocal: '10:00',
      endTimeLocal: '11:30',
    });
    expect(patch.scope).toBe('THIS_ONLY');

    const cancel = cancelMeetingBookingSchema.parse({
      scope: 'THIS_ONLY',
      reason: 'Holiday conflict on Dec 8 occurrence',
    });
    expect(cancel.scope).toBe('THIS_ONLY');

    expect(respondMeetingRsvpSchema.parse({ rsvpStatus: 'ACCEPTED' }).rsvpStatus).toBe('ACCEPTED');
    expect(
      upsertMeetingMinutesSchema.parse({
        summaryEn: 'Approved Q1 roadmap.',
        decisions: ['Launch pilot in DEPT_01'],
        publish: true,
      }).publish,
    ).toBe(true);

    const action = addMeetingActionItemSchema.parse({
      titleLo: 'ກະກຽມເອກະສານ',
      titleEn: 'Prepare Q1 budget brief',
      assigneeEmployeeId: '11111111-1111-4111-8111-111111111111',
      dueDate: '2026-12-10',
      priority: 'HIGH',
      createLinkedTask: true,
    });
    expect(action.createLinkedTask).toBe(true);
    expect(action.priority).toBe('HIGH');
  });
});
