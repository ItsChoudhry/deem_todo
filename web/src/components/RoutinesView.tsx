import type { RoutineSummary, TaskRecord } from '../api/types';
import {
  formatRecurrenceLabel,
  formatRelativeDayLabel,
  formatShortDate,
} from '../utils/dates';

interface RoutinesViewProps {
  routines: RoutineSummary[];
  today: string;
  onEditTask: (task: TaskRecord) => void;
  onToggleArchive: (task: TaskRecord) => Promise<void>;
}

export function RoutinesView({
  routines,
  today,
  onEditTask,
  onToggleArchive,
}: RoutinesViewProps) {
  const active = routines.filter((r) => !r.task.archivedAt);
  const paused = routines.filter((r) => Boolean(r.task.archivedAt));

  return (
    <div>
      <section className="section-card">
        <h1 className="section-heading">Active Routines</h1>
        <p className="section-sub">
          Daily habits and recurring chores. Each one moves to Done when you tick it and resets fresh on its next day.
        </p>

        {active.length === 0 ? (
          <div className="empty-state">
            <h3>No repeating tasks yet</h3>
            <p>
              Switch the composer to <strong>Repeating</strong> on the Today tab to add a daily habit or household chore.
            </p>
          </div>
        ) : (
          <div className="routine-list">
            {active.map((r) => {
              const cadence = formatRecurrenceLabel(
                r.task.recurrenceType,
                r.task.recurrenceInterval,
                r.task.recurrenceDays,
                r.task.recurrenceMonthDay
              );
              return (
                <div key={r.task.id} className="routine-card">
                  <div className="routine-top">
                    <div>
                      <div className="routine-name">{r.task.title}</div>
                      <div className="task-meta">
                        <span className="meta-pill cadence">↻ {cadence}</span>
                        {r.task.rolloverIfMissed && (
                          <span className="meta-pill rollover">Carries over if missed</span>
                        )}
                        {r.nextDueDate && (
                          <span className="meta-pill">
                            Next: {formatRelativeDayLabel(r.nextDueDate, today)}
                          </span>
                        )}
                        {r.lastCompletedDate && (
                          <span className="meta-pill">
                            Last done: {formatRelativeDayLabel(r.lastCompletedDate, today)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => onEditTask(r.task)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => onToggleArchive(r.task)}
                      >
                        Pause
                      </button>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <div className="dots-row" aria-label="Last 14 days">
                      {r.dots.map((dot) => (
                        <span
                          key={dot.date}
                          className={`consistency-dot ${dot.status}`}
                          title={`${formatShortDate(dot.date)}: ${dot.status.replace('_', ' ')}`}
                        />
                      ))}
                    </div>
                    <span style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                      {r.task.recurrenceType === 'after_completion'
                        ? `Done ${r.completedCount}× in 14 days`
                        : `${r.completedCount} of ${r.scheduledCount} days`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {paused.length > 0 && (
        <section className="section-card">
          <h2 className="section-heading">Paused Routines</h2>
          <p className="section-sub">
            Hidden from Today while keeping their past completions in your History logbook.
          </p>
          <div className="routine-list">
            {paused.map((r) => (
              <div key={r.task.id} className="routine-card paused">
                <div className="routine-top">
                  <div>
                    <div className="routine-name">{r.task.title}</div>
                    <div className="task-meta">
                      <span className="meta-pill">
                        ↻{' '}
                        {formatRecurrenceLabel(
                          r.task.recurrenceType,
                          r.task.recurrenceInterval,
                          r.task.recurrenceDays,
                          r.task.recurrenceMonthDay
                        )}
                      </span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => onToggleArchive(r.task)}
                    >
                      Resume
                    </button>
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => onEditTask(r.task)}
                    >
                      Edit
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
