import type { HistoryResponse } from '../api/types';
import {
  formatFullDayHeading,
  formatRecurrenceLabel,
  formatRelativeDayLabel,
  formatShortDate,
  formatTimeShort,
} from '../utils/dates';

interface HistoryViewProps {
  history: HistoryResponse | null;
  today: string;
}

export function HistoryView({ history, today }: HistoryViewProps) {
  const routines = history?.routines ?? [];
  const logbook = history?.logbook ?? [];

  return (
    <div>
      <section className="section-card">
        <h1 className="section-heading">Routine Rhythm</h1>
        <p className="section-sub">
          A gentle 30-day view of your consistency — no streak pressure, just proof of progress.
        </p>

        {routines.length === 0 ? (
          <div className="empty-state">
            <p>Add a repeating routine to see your gentle consistency dots here.</p>
          </div>
        ) : (
          <div className="routine-list">
            {routines.map((r) => {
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
                      <span className="meta-pill cadence" style={{ marginTop: 4 }}>
                        ↻ {cadence}
                      </span>
                    </div>
                    <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--sage-ink)' }}>
                      {r.task.recurrenceType === 'after_completion'
                        ? `Done ${r.completedCount}× this month`
                        : `${r.completedCount} of ${r.scheduledCount} days`}
                    </span>
                  </div>
                  <div className="dots-row" aria-label={`Last ${r.dots.length} days`}>
                    {r.dots.map((dot) => (
                      <span
                        key={dot.date}
                        className={`consistency-dot ${dot.status}`}
                        title={`${formatShortDate(dot.date)}: ${dot.status.replace('_', ' ')}`}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="section-card">
        <h2 className="section-heading">Completed Logbook</h2>
        <p className="section-sub">Everything you&apos;ve finished, day by day.</p>

        {logbook.length === 0 ? (
          <div className="empty-state">
            <p>Completed tasks will gather here as you check them off.</p>
          </div>
        ) : (
          <div>
            {logbook.map((group) => (
              <div key={group.date} className="logbook-group">
                <h3 className="logbook-date">
                  {formatRelativeDayLabel(group.date, today)} —{' '}
                  {formatFullDayHeading(group.date)}
                </h3>
                <div className="logbook-entries">
                  {group.entries.map((entry) => (
                    <div
                      key={`${entry.taskId}-${entry.completedDate}`}
                      className="logbook-item"
                    >
                      <div className="logbook-item-left">
                        <span
                          style={{
                            color: 'var(--sage)',
                            fontWeight: 700,
                            flexShrink: 0,
                          }}
                        >
                          ✓
                        </span>
                        <span>{entry.title}</span>
                        {entry.kind === 'repeating' && (
                          <span className="meta-pill cadence">↻ Routine</span>
                        )}
                      </div>
                      <span style={{ fontSize: '0.78rem', color: 'var(--ink-faint)' }}>
                        {formatTimeShort(entry.completedAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
