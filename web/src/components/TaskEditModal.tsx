import { useState } from 'react';
import type { RecurrenceType, TaskKind, TaskRecord, UpdateTaskPayload } from '../api/types';
import { addDays } from '../utils/dates';

interface TaskEditModalProps {
  task: TaskRecord;
  today: string;
  onClose: () => void;
  onSave: (id: string, payload: UpdateTaskPayload) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const WEEKDAY_LABELS = [
  { num: 1, short: 'M', full: 'Monday' },
  { num: 2, short: 'T', full: 'Tuesday' },
  { num: 3, short: 'W', full: 'Wednesday' },
  { num: 4, short: 'T', full: 'Thursday' },
  { num: 5, short: 'F', full: 'Friday' },
  { num: 6, short: 'S', full: 'Saturday' },
  { num: 7, short: 'S', full: 'Sunday' },
];

export function TaskEditModal({
  task,
  today,
  onClose,
  onSave,
  onDelete,
}: TaskEditModalProps) {
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [kind, setKind] = useState<TaskKind>(task.kind);
  const [scheduledDate, setScheduledDate] = useState(task.scheduledDate);
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>(
    task.recurrenceType ?? 'daily'
  );
  const [interval, setInterval] = useState(task.recurrenceInterval ?? 3);
  const [selectedDays, setSelectedDays] = useState<number[]>(
    task.recurrenceDays && task.recurrenceDays.length > 0
      ? task.recurrenceDays
      : [1, 3, 5]
  );
  const [monthDay, setMonthDay] = useState(task.recurrenceMonthDay ?? 1);
  const [rollover, setRollover] = useState(task.rolloverIfMissed);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function toggleWeekday(num: number) {
    setSelectedDays((prev) => {
      if (prev.includes(num)) {
        return prev.length > 1 ? prev.filter((d) => d !== num) : prev;
      }
      return [...prev, num].sort((a, b) => a - b);
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      const payload: UpdateTaskPayload = {
        title: title.trim(),
        notes: notes.trim(),
        kind,
        scheduledDate,
        rolloverIfMissed:
          kind === 'repeating' && recurrenceType === 'daily' ? false : rollover,
      };
      if (kind === 'repeating') {
        payload.recurrenceType = recurrenceType;
        if (recurrenceType === 'specific_days') {
          payload.recurrenceDays = selectedDays;
        } else if (
          recurrenceType === 'every_n_days' ||
          recurrenceType === 'after_completion'
        ) {
          payload.recurrenceInterval = Math.max(1, Math.min(365, interval || 1));
        } else if (recurrenceType === 'monthly_day') {
          payload.recurrenceMonthDay = Math.max(1, Math.min(31, monthDay || 1));
        }
      }
      await onSave(task.id, payload);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function handleArchiveToggle() {
    setBusy(true);
    try {
      await onSave(task.id, { archived: !task.archivedAt });
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    try {
      await onDelete(task.id);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  const showRolloverToggle = kind === 'one_off' || recurrenceType !== 'daily';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Edit task"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2>Edit Task</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="edit-title">Title</label>
            <input
              id="edit-title"
              className="text-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={200}
            />
          </div>

          <div className="field">
            <label htmlFor="edit-notes">Notes</label>
            <textarea
              id="edit-notes"
              className="textarea-input"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional details…"
              maxLength={2000}
            />
          </div>

          <div className="field">
            <label>Task type</label>
            <div className="segmented" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={kind === 'one_off' ? 'active' : ''}
                onClick={() => setKind('one_off')}
              >
                One-off
              </button>
              <button
                type="button"
                className={kind === 'repeating' ? 'active' : ''}
                onClick={() => setKind('repeating')}
              >
                Repeating
              </button>
            </div>
          </div>

          <div className="field">
            <label htmlFor="edit-date">
              {kind === 'one_off' ? 'Scheduled date' : 'Starts on'}
            </label>
            <input
              id="edit-date"
              type="date"
              className="text-input"
              value={scheduledDate}
              onChange={(e) => setScheduledDate(e.target.value)}
            />
            {kind === 'one_off' && (
              <div className="quick-dates-row">
                <button
                  type="button"
                  className="date-pill-btn"
                  onClick={() => setScheduledDate(today)}
                >
                  Today
                </button>
                <button
                  type="button"
                  className="date-pill-btn"
                  onClick={() => setScheduledDate(addDays(today, 1))}
                >
                  Tomorrow
                </button>
                <button
                  type="button"
                  className="date-pill-btn"
                  onClick={() => setScheduledDate(addDays(today, 7))}
                >
                  Next week
                </button>
              </div>
            )}
          </div>

          {kind === 'repeating' && (
            <div className="field">
              <label htmlFor="edit-rec">Repeat cadence</label>
              <select
                id="edit-rec"
                className="select-input"
                value={recurrenceType}
                onChange={(e) =>
                  setRecurrenceType(e.target.value as RecurrenceType)
                }
              >
                <option value="daily">Every day</option>
                <option value="weekdays">Weekdays (Mon–Fri)</option>
                <option value="specific_days">Pick days of week</option>
                <option value="every_n_days">Every X days</option>
                <option value="monthly_day">Monthly</option>
                <option value="after_completion">X days after done</option>
              </select>

              {recurrenceType === 'specific_days' && (
                <div className="weekday-picker" style={{ marginTop: 8 }}>
                  {WEEKDAY_LABELS.map((d) => (
                    <button
                      key={d.num}
                      type="button"
                      className={`weekday-chip ${selectedDays.includes(d.num) ? 'active' : ''}`}
                      onClick={() => toggleWeekday(d.num)}
                    >
                      {d.short}
                    </button>
                  ))}
                </div>
              )}

              {(recurrenceType === 'every_n_days' ||
                recurrenceType === 'after_completion') && (
                <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>Every</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    className="text-input"
                    style={{ width: 90 }}
                    value={interval}
                    onChange={(e) => setInterval(Number(e.target.value))}
                  />
                  <span>
                    {recurrenceType === 'after_completion'
                      ? 'days after last done'
                      : 'days'}
                  </span>
                </div>
              )}

              {recurrenceType === 'monthly_day' && (
                <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>On day</span>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    className="text-input"
                    style={{ width: 90 }}
                    value={monthDay}
                    onChange={(e) => setMonthDay(Number(e.target.value))}
                  />
                  <span>of each month</span>
                </div>
              )}
            </div>
          )}

          {showRolloverToggle && (
            <div className="field">
              <label>If missed</label>
              <button
                type="button"
                className={`toggle-pill ${rollover ? 'active' : ''}`}
                style={{ width: 'fit-content' }}
                aria-pressed={rollover}
                onClick={() => setRollover((v) => !v)}
              >
                <span className="toggle-dot" aria-hidden="true" />
                <span>
                  {rollover
                    ? 'Carry over gently to the next day'
                    : 'Do not carry over — let it go'}
                </span>
              </button>
            </div>
          )}

          <div className="modal-footer">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {task.kind === 'repeating' && (
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={busy}
                  onClick={handleArchiveToggle}
                >
                  {task.archivedAt ? 'Resume Routine' : 'Pause Routine'}
                </button>
              )}
              {!confirmDelete ? (
                <button
                  type="button"
                  className="danger-btn"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete
                </button>
              ) : (
                <button
                  type="button"
                  className="danger-btn"
                  disabled={busy}
                  onClick={handleDelete}
                >
                  Confirm Delete
                </button>
              )}
            </div>

            <div className="modal-footer-right">
              <button type="button" className="secondary-btn" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="primary-btn"
                disabled={!title.trim() || busy}
              >
                Save
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
