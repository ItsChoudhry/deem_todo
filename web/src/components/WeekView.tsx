import { useState } from 'react';
import type { CreateTaskPayload, DayTaskItem, WeekResponse } from '../api/types';
import {
  addDays,
  formatShortDate,
  formatWeekdayShort,
  parseIsoDate,
  startOfWeekMonday,
} from '../utils/dates';

interface WeekViewProps {
  week: WeekResponse | null;
  weekStart: string;
  today: string;
  defaultOneOffRollover: boolean;
  onChangeWeekStart: (start: string) => void;
  onOpenDay: (date: string) => void;
  onQuickAdd: (payload: CreateTaskPayload) => Promise<void>;
  onToggleComplete: (task: DayTaskItem, date: string) => Promise<void>;
}

export function WeekView({
  week,
  weekStart,
  today,
  defaultOneOffRollover,
  onChangeWeekStart,
  onOpenDay,
  onQuickAdd,
  onToggleComplete,
}: WeekViewProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const thisWeekStart = startOfWeekMonday(today);
  const weekEnd = addDays(weekStart, 6);

  async function submitDraft(date: string, e: React.FormEvent) {
    e.preventDefault();
    const title = (drafts[date] ?? '').trim();
    if (!title) return;
    setDrafts((prev) => ({ ...prev, [date]: '' }));
    await onQuickAdd({
      title,
      kind: 'one_off',
      scheduledDate: date,
      rolloverIfMissed: defaultOneOffRollover,
    });
  }

  return (
    <div>
      <div className="week-header">
        <div>
          <div className="day-eyebrow">Week Overview</div>
          <h1 className="day-heading">
            {formatShortDate(weekStart)} – {formatShortDate(weekEnd)}
          </h1>
        </div>
        <div className="day-switcher">
          <button
            type="button"
            className="date-pill-btn"
            onClick={() => onChangeWeekStart(addDays(weekStart, -7))}
          >
            ← Prev week
          </button>
          <button
            type="button"
            className={`date-pill-btn ${weekStart === thisWeekStart ? 'active' : ''}`}
            onClick={() => onChangeWeekStart(thisWeekStart)}
          >
            This Week
          </button>
          <button
            type="button"
            className="date-pill-btn"
            onClick={() => onChangeWeekStart(addDays(weekStart, 7))}
          >
            Next week →
          </button>
        </div>
      </div>

      <div className="week-grid">
        {(week?.days ?? []).map((day) => {
          const isToday = day.date === today;
          const dayNum = parseIsoDate(day.date).getDate();
          return (
            <div
              key={day.date}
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
                  {isToday ? ' · Today' : ''}
                </span>
                <span className="week-day-num">{dayNum}</span>
              </button>

              <div className="week-items">
                {day.todo.map((t) => (
                  <div key={t.id} className="week-item">
                    <button
                      type="button"
                      className="week-check"
                      aria-label={`Mark "${t.title}" done`}
                      onClick={() => onToggleComplete(t, day.date)}
                    />
                    <span>
                      {t.title}
                      {t.kind === 'repeating' && (
                        <span style={{ color: 'var(--sage)', marginLeft: 4 }}>
                          ↻
                        </span>
                      )}
                    </span>
                  </div>
                ))}
                {day.done.map((t) => (
                  <div key={t.id} className="week-item done">
                    <button
                      type="button"
                      className="week-check checked"
                      aria-label={`Move "${t.title}" back to To Do`}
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
                    <span>{t.title}</span>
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
                  value={drafts[day.date] ?? ''}
                  onChange={(e) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [day.date]: e.target.value,
                    }))
                  }
                />
              </form>
            </div>
          );
        })}
      </div>
    </div>
  );
}
