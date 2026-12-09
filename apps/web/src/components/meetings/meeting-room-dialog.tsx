'use client';

import * as React from 'react';
import type { MeetingRoomDto } from '@moffice/types';
import { Button, FormDialog, Input } from '@moffice/ui';
import { useAppContext } from '@/components/app-context';
import { ApiClientError, meetingsApi } from '@/lib/api';

const EQUIPMENT_KEYS = [
  'PROJECTOR',
  'VIDEO_CONF',
  'AUDIO_SYSTEM',
  'WHITEBOARD',
  'TELECONF',
  'TV_DISPLAY',
  'ACCESSIBLE',
] as const;

export function MeetingRoomDialog({
  open,
  room,
  onClose,
  onSaved,
}: {
  open: boolean;
  room: MeetingRoomDto | null;
  onClose: () => void;
  onSaved: (saved: MeetingRoomDto) => void;
}) {
  const { t } = useAppContext();

  const [roomCode, setRoomCode] = React.useState('');
  const [nameLo, setNameLo] = React.useState('');
  const [nameEn, setNameEn] = React.useState('');
  const [locationLo, setLocationLo] = React.useState('');
  const [locationEn, setLocationEn] = React.useState('');
  const [floor, setFloor] = React.useState('');
  const [capacity, setCapacity] = React.useState(10);
  const [equipment, setEquipment] = React.useState<string[]>(['PROJECTOR', 'WHITEBOARD']);
  const [descriptionLo, setDescriptionLo] = React.useState('');
  const [descriptionEn, setDescriptionEn] = React.useState('');
  const [requiresApproval, setRequiresApproval] = React.useState(false);
  const [isActive, setIsActive] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (room) {
      setRoomCode(room.roomCode);
      setNameLo(room.nameLo);
      setNameEn(room.nameEn);
      setLocationLo(room.locationLo);
      setLocationEn(room.locationEn);
      setFloor(room.floor ?? '');
      setCapacity(room.capacity);
      setEquipment(room.equipment ?? []);
      setDescriptionLo(room.descriptionLo ?? '');
      setDescriptionEn(room.descriptionEn ?? '');
      setRequiresApproval(room.requiresApproval);
      setIsActive(room.isActive);
    } else {
      setRoomCode('');
      setNameLo('');
      setNameEn('');
      setLocationLo('');
      setLocationEn('');
      setFloor('');
      setCapacity(10);
      setEquipment(['PROJECTOR', 'WHITEBOARD']);
      setDescriptionLo('');
      setDescriptionEn('');
      setRequiresApproval(false);
      setIsActive(true);
    }
  }, [open, room]);

  const toggleEquip = (code: string) => {
    setEquipment((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const saved = room
        ? await meetingsApi.updateRoom(room.id, {
            nameLo: nameLo.trim(),
            nameEn: nameEn.trim(),
            locationLo: locationLo.trim(),
            locationEn: locationEn.trim(),
            floor: floor.trim() || null,
            capacity: Number(capacity),
            equipment,
            descriptionLo: descriptionLo.trim() || null,
            descriptionEn: descriptionEn.trim() || null,
            requiresApproval,
            isActive,
          })
        : await meetingsApi.createRoom({
            roomCode: roomCode.trim() ? roomCode.trim().toUpperCase() : undefined,
            nameLo: nameLo.trim(),
            nameEn: nameEn.trim(),
            locationLo: locationLo.trim(),
            locationEn: locationEn.trim(),
            floor: floor.trim() || null,
            capacity: Number(capacity),
            equipment,
            descriptionLo: descriptionLo.trim() || null,
            descriptionEn: descriptionEn.trim() || null,
            requiresApproval,
            isActive,
          });
      onSaved(saved.data);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : t.app.retry);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={room ? t.meetings.actions.editRoom : t.meetings.actions.registerRoom}
      closeLabel={t.app.close}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {errorMsg ? (
          <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
            {errorMsg}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t.meetings.fields.roomCode}
            </label>
            <Input
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              disabled={Boolean(room)}
              placeholder="RM-CONF-04"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t.meetings.fields.floor}
            </label>
            <Input value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="2F" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t.meetings.fields.capacity} *
            </label>
            <Input
              type="number"
              min={1}
              max={2000}
              required
              value={capacity}
              onChange={(e) => setCapacity(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t.meetings.fields.nameLo} *
            </label>
            <Input required value={nameLo} onChange={(e) => setNameLo(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t.meetings.fields.nameEn} *
            </label>
            <Input required value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t.meetings.fields.locationLo} *
            </label>
            <Input required value={locationLo} onChange={(e) => setLocationLo(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t.meetings.fields.locationEn} *
            </label>
            <Input required value={locationEn} onChange={(e) => setLocationEn(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            {t.meetings.fields.equipment}
          </label>
          <div className="flex flex-wrap gap-2">
            {EQUIPMENT_KEYS.map((code) => {
              const checked = equipment.includes(code);
              return (
                <label
                  key={code}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition ${
                    checked
                      ? 'border-[#0057B8] bg-[#0057B8]/10 font-semibold text-[#0057B8] dark:border-[#0EA5E9] dark:bg-[#0EA5E9]/15 dark:text-[#0EA5E9]'
                      : 'border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleEquip(code)}
                    className="h-3.5 w-3.5 rounded"
                  />
                  <span>{t.meetings.equipmentLabels[code] ?? code}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={requiresApproval}
              onChange={(e) => setRequiresApproval(e.target.checked)}
              className="h-4 w-4 rounded"
            />
            <span>{t.meetings.fields.requiresApproval}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded"
            />
            <span>{t.meetings.fields.roomActive}</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t.app.cancel}
          </Button>
          <Button type="submit" disabled={submitting}>
            {t.app.save}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}
