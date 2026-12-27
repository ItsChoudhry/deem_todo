import { useEffect, useRef, useState } from 'react';
import type { CreateTaskPayload, RecurrenceType, TaskKind } from '../api/types';
import { formatRelativeDayLabel, parseIsoDate } from '../utils/dates';

interface TaskComposerProps {
  viewDate: string;
  today: string;
  defaultOneOffRollover: boolean;
  initialKind?: TaskKind;
  lockKind?: TaskKind;
  placeholder?: string;
  onCreate: (payload: CreateTaskPayload) => Promise<void>;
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

export function TaskComposer({
  viewDate,
  today,
  defaultOneOffRollover,
  initialKind = 'one_off',
  lockKind,
  placeholder,
  onCreate,
}: TaskComposerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const startingKind = lockKind ?? initialKind;
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const [kind, setKind] = useState<TaskKind>(startingKind);
  const [scheduledDate, setScheduledDate] = useState(viewDate);
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>('daily');
  const [interval, setInterval] = useState(3);
  const [selectedDays, setSelectedDays] = useState<number[]>([1, 3, 5]);
  const [monthDay, setMonthDay] = useState(() => parseIsoDate(viewDate).getDate());
  const [rollover, setRollover] = useState(
    startingKind === 'one_off' ? defaultOneOffRollover : false
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setScheduledDate(viewDate);
    setMonthDay(parseIsoDate(viewDate).getDate());
  }, [viewDate]);

  useEffect(() => {
    if (kind === 'one_off') {
      setRollover(defaultOneOffRollover);
    }
  }, [defaultOneOffRollover, kind]);

  useEffect(() => {
    if (lockKind) return;
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.key.toLowerCase() === 'n' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'SELECT'
      ) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lockKind]);

  function switchKind(nextKind: TaskKind) {
    if (lockKind) return;
    setKind(nextKind);
    if (nextKind === 'one_off') {
      setRollover(defaultOneOffRollover);
    } else {
      setRollover(recurrenceType === 'after_completion');
    }
  }

  function handleRecurrenceChange(next: RecurrenceType) {
    setRecurrenceType(next);
    if (next === 'after_completion') {
      setRollover(true);
    } else {
      setRollover(false);
    }
  }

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
    const trimmed = title.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const payload: CreateTaskPayload = {
        title: trimmed,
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
      await onCreate(payload);
      setTitle('');
      setNotes('');
      setShowNotes(false);
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  const showRolloverToggle = kind === 'one_off' || recurrenceType !== 'daily';

  return (
    <form className="composer-card" onSubmit={handleSubmit}>
      <div className="composer-top">
        <input
          ref={inputRef}
          className="composer-input"
          type="text"
          placeholder={
            placeholder ??
            `Add a task for ${formatRelativeDayLabel(viewDate, today)}…`
          }
          aria-label={lockKind === 'repeating' ? 'New routine title' : 'New task title'}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
        />
        <button
          type="submit"
          className="primary-btn"
          disabled={!title.trim() || busy}
        >
          {busy ? 'Adding…' : lockKind === 'repeating' ? 'Add Routine' : 'Add'}
        </button>
      </div>

      <div className="composer-controls">
        {!lockKind && (
          <div className="kind-switch" role="group" aria-label="Task type">
            <button
              type="button"
              className={kind === 'one_off' ? 'active' : ''}
              onClick={() => switchKind('one_off')}
            >
              One-off
            </button>
            <button
              type="button"
              className={kind === 'repeating' ? 'active' : ''}
              onClick={() => switchKind('repeating')}
            >
              Repeating
            </button>
          </div>
        )}

        {kind === 'one_off' ? (
          <input
            type="date"
            className="chip-input"
            aria-label="Scheduled date"
            value={scheduledDate}
            onChange={(e) => setScheduledDate(e.target.value)}
          />
        ) : (
          <>
            <select
              className="chip-select"
              aria-label="Repeat cadence"
              value={recurrenceType}
              onChange={(e) =>
                handleRecurrenceChange(e.target.value as RecurrenceType)
              }
            >
              <option value="daily">Every day</option>
              <option value="weekdays">Weekdays (Mon–Fri)</option>
              <option value="specific_days">Pick days of week</option>
              <option value="every_n_days">Every N days</option>
              <option value="monthly_day">Monthly</option>
              <option value="after_completion">N days after done</option>
            </select>

            {recurrenceType === 'specific_days' && (
              <div className="weekday-picker" role="group" aria-label="Days of week">
                {WEEKDAY_LABELS.map((d) => (
                  <button
                    key={d.num}
                    type="button"
                    title={d.full}
                    aria-pressed={selectedDays.includes(d.num)}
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
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: '0.82rem',
                  color: 'var(--ink-muted)',
                }}
              >
                <span>Every</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  className="chip-input chip-number"
                  value={interval}
                  onChange={(e) => setInterval(Number(e.target.value))}
                />
                <span>
                  {recurrenceType === 'after_completion'
                    ? 'days after done'
                    : 'days'}
                </span>
              </label>
            )}

            {recurrenceType === 'monthly_day' && (
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: '0.82rem',
                  color: 'var(--ink-muted)',
                }}
              >
                <span>Day</span>
                <input
                  type="number"
                  min={1}
                  max={31}
                  className="chip-input chip-number"
                  value={monthDay}
                  onChange={(e) => setMonthDay(Number(e.target.value))}
                />
                <span>of month</span>
              </label>
            )}
          </>
        )}

        {showRolloverToggle && (
          <button
            type="button"
            className={`toggle-pill ${rollover ? 'active' : ''}`}
            aria-pressed={rollover}
            onClick={() => setRollover((v) => !v)}
            title={
              rollover
                ? 'If missed, this task gently carries over to tomorrow'
                : 'If missed, it will not carry over to the next day'
            }
          >
            <span className="toggle-dot" aria-hidden="true" />
            <span>{rollover ? 'Carry over if missed' : 'No rollover if missed'}</span>
          </button>
        )}

        <button
          type="button"
          className="toggle-pill"
          onClick={() => setShowNotes((v) => !v)}
        >
          {showNotes ? 'Hide note' : '+ Note'}
        </button>
      </div>

      {showNotes && (
        <div className="composer-notes">
          <textarea
            className="textarea-input"
            rows={2}
            placeholder="Optional note…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={2000}
          />
        </div>
      )}
    </form>
  );
}
