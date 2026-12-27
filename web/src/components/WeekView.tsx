import { useState } from 'react';
import type { CreateTaskPayload, DayTaskItem, WeekResponse } from '../api/types';
import {
  addDays,
  formatRelativeDayLabel,
  formatShortDate,
  formatWeekdayShort,
  parseIsoDate,
} from '../utils/dates';

interface WeekViewProps {
  week: WeekResponse | null;
  weekStart: string;
  today: string;
  loading: boolean;
  defaultOneOffRollover: boolean;
  onChangeWeekStart: (start: string) => void;
  onOpenDay: (date: string) => void;
  onQuickAdd: (payload: CreateTaskPayload) => Promise<void>;
  onToggleComplete: (task: DayTaskItem, date: string) => Promise<void>;
  onEditTask: (task: DayTaskItem) => void;
}

export function WeekView({
  week,
  weekStart,
  today,
  loading,
  defaultOneOffRollover,
  onChangeWeekStart,
  onOpenDay,
  onQuickAdd,
  onToggleComplete,
  onEditTask,
}: WeekViewProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [addingDate, setAddingDate] = useState<string | null>(null);
  const weekEnd = addDays(weekStart, 6);

  async function submitDraft(date: string, e: React.FormEvent) {
    e.preventDefault();
    const title = (drafts[date] ?? '').trim();
    if (!title || addingDate === date) return;
    setAddingDate(date);
    try {
      await onQuickAdd({
        title,
        kind: 'one_off',
        scheduledDate: date,
        rolloverIfMissed: defaultOneOffRollover,
      });
      setDrafts((prev) => ({ ...prev, [date]: '' }));
    } finally {
      setAddingDate(null);
    }
  }

  return (
    <div>
      <div className="week-header">
        <div>
          <div className="day-eyebrow">
            <span>Next 7 Days</span>
            {loading && <span style={{ opacity: 0.6 }}>· Syncing…</span>}
          </div>
          <h1 className="day-heading">
            {formatShortDate(weekStart)} – {formatShortDate(weekEnd)}
          </h1>
          <p className="section-sub" style={{ margin: '4px 0 0' }}>
            Plan ahead across the week. Tap a day header to open its full To Do / Done board, or tap a task to edit or reschedule it.
          </p>
        </div>
        <div className="day-switcher" aria-label="Week navigation">
          <button
            type="button"
            className="date-pill-btn"
            onClick={() => onChangeWeekStart(addDays(weekStart, -7))}
          >
            ← Prev 7 days
          </button>
          <button
            type="button"
            className={`date-pill-btn ${weekStart === today ? 'active' : ''}`}
            onClick={() => onChangeWeekStart(today)}
          >
            From Today
          </button>
          <button
            type="button"
            className="date-pill-btn"
            onClick={() => onChangeWeekStart(addDays(weekStart, 7))}
          >
            Next 7 days →
          </button>
        </div>
      </div>

      {!week && loading ? (
        <div className="section-card">
          <div className="empty-state">
            <p>Loading your week…</p>
          </div>
        </div>
      ) : (
        <div className="week-grid">
          {(week?.days ?? []).map((day) => {
            const isToday = day.date === today;
            const dayNum = parseIsoDate(day.date).getDate();
            const rel = formatRelativeDayLabel(day.date, today);
            const showRel = rel === 'Today' || rel === 'Tomorrow' || rel === 'Yesterday';
            const draftVal = drafts[day.date] ?? '';
            return (
              <section
                key={day.date}
                aria-label={`${formatWeekdayShort(day.date)} ${day.date}`}
                className={`week-day-card ${isToday ? 'is-today' : ''}`}
              >
                <button
                  type="button"
                  className="week-day-head"
                  onClick={() => onOpenDay(day.date)}
                  title={`Open ${formatShortDate(day.date)}`}
                >
                  <span className="week-day-name">
                    {formatWeekdayShort(day.date)}
                    {showRel ? ` · ${rel}` : ''}
                  </span>
                  <span className="week-day-num">{dayNum}</span>
                </button>

                <div className="week-items">
                  {day.todo.length === 0 && day.done.length === 0 && (
                    <div className="week-empty-hint">No tasks yet</div>
                  )}
                  {day.todo.map((t) => (
                    <div key={t.id} className="week-item">
                      <button
                        type="button"
                        className="week-check"
                        aria-label={`Mark "${t.title}" done on ${day.date}`}
                        onClick={() => onToggleComplete(t, day.date)}
                      />
                      <button
                        type="button"
                        className="week-item-title-btn"
                        onClick={() => onEditTask(t)}
                      >
                        {t.title}
                        {t.kind === 'repeating' && (
                          <span style={{ color: 'var(--sage)', marginLeft: 4 }}>
                            ↻
                          </span>
                        )}
                      </button>
                    </div>
                  ))}
                  {day.done.map((t) => (
                    <div key={t.id} className="week-item done">
                      <button
                        type="button"
                        className="week-check checked"
                        aria-label={`Move "${t.title}" back to To Do on ${day.date}`}
                        onClick={() => onToggleComplete(t, day.date)}
                      >
                        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
                          <path
                            d="M3.5 8.5L6.5 11.5L12.5 4.5"
                            stroke="currentColor"
                            strokeWidth="2.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="week-item-title-btn"
                        onClick={() => onEditTask(t)}
                      >
                        {t.title}
                      </button>
                    </div>
                  ))}
                </div>

                <form
                  className="week-quick-add"
                  onSubmit={(e) => submitDraft(day.date, e)}
                >
                  <input
                    type="text"
                    placeholder="+ Add task…"
                    aria-label={`Add task for ${day.date}`}
                    value={draftVal}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [day.date]: e.target.value,
                      }))
                    }
                  />
                  {draftVal.trim().length > 0 && (
                    <button
                      type="submit"
                      className="week-add-btn"
                      aria-label={`Submit task for ${day.date}`}
                      disabled={addingDate === day.date}
                    >
                      +
                    </button>
                  )}
                </form>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
