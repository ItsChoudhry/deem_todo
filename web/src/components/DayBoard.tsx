import { useState } from 'react';
import type { CreateTaskPayload, DayBoardResponse, DayTaskItem } from '../api/types';
import {
  addDays,
  formatFullDayHeading,
  formatRecurrenceLabel,
  formatRelativeDayLabel,
  formatRolloverBadge,
  formatTimeShort,
} from '../utils/dates';
import { TaskComposer } from './TaskComposer';

interface DayBoardProps {
  board: DayBoardResponse | null;
  viewDate: string;
  today: string;
  loading: boolean;
  defaultOneOffRollover: boolean;
  onChangeDate: (date: string) => void;
  onCreateTask: (payload: CreateTaskPayload) => Promise<void>;
  onToggleComplete: (task: DayTaskItem) => Promise<void>;
  onSkipRolledOver: (task: DayTaskItem) => Promise<void>;
  onEditTask: (task: DayTaskItem) => void;
  onReorderTodo: (orderedIds: string[]) => Promise<void>;
}

export function DayBoard({
  board,
  viewDate,
  today,
  loading,
  defaultOneOffRollover,
  onChangeDate,
  onCreateTask,
  onToggleComplete,
  onSkipRolledOver,
  onEditTask,
  onReorderTodo,
}: DayBoardProps) {
  const [mobileTab, setMobileTab] = useState<'all' | 'todo' | 'done'>('all');
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const todo = board?.todo ?? [];
  const done = board?.done ?? [];
  const total = todo.length + done.length;
  const pct = total > 0 ? Math.round((done.length / total) * 100) : 0;

  const yesterday = addDays(today, -1);
  const tomorrow = addDays(today, 1);

  async function handleDrop(targetId: string) {
    if (!dragId || dragId === targetId) {
      setDragId(null);
      setDragOverId(null);
      return;
    }
    const ids = todo.map((t) => t.id);
    const fromIdx = ids.indexOf(dragId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, dragId);
    setDragId(null);
    setDragOverId(null);
    await onReorderTodo(ids);
  }

  return (
    <div>
      <section className="day-hero">
        <div className="day-heading-wrap">
          <div className="day-eyebrow">
            <span>{formatRelativeDayLabel(viewDate, today)}</span>
            {loading && <span style={{ opacity: 0.6 }}>· Syncing…</span>}
          </div>
          <h1 className="day-heading">{formatFullDayHeading(viewDate)}</h1>
        </div>

        <div className="day-switcher" aria-label="Day navigation">
          <button
            type="button"
            className="date-pill-btn"
            aria-label="Previous day"
            onClick={() => onChangeDate(addDays(viewDate, -1))}
          >
            ←
          </button>
          <button
            type="button"
            className={`date-pill-btn ${viewDate === yesterday ? 'active' : ''}`}
            onClick={() => onChangeDate(yesterday)}
          >
            Yesterday
          </button>
          <button
            type="button"
            className={`date-pill-btn ${viewDate === today ? 'active' : ''}`}
            onClick={() => onChangeDate(today)}
          >
            Today
          </button>
          <button
            type="button"
            className={`date-pill-btn ${viewDate === tomorrow ? 'active' : ''}`}
            onClick={() => onChangeDate(tomorrow)}
          >
            Tomorrow
          </button>
          <button
            type="button"
            className="date-pill-btn"
            aria-label="Next day"
            onClick={() => onChangeDate(addDays(viewDate, 1))}
          >
            →
          </button>
          <input
            type="date"
            className="date-input-pill"
            aria-label="Jump to date"
            value={viewDate}
            onChange={(e) => {
              if (e.target.value) onChangeDate(e.target.value);
            }}
          />
        </div>
      </section>

      {total > 0 && (
        <div className="progress-row" aria-label="Daily progress">
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <span className="progress-label">
            {done.length} of {total} done
          </span>
        </div>
      )}

      <TaskComposer
        viewDate={viewDate}
        today={today}
        defaultOneOffRollover={defaultOneOffRollover}
        onCreate={onCreateTask}
      />

      <div className="mobile-board-tabs" role="tablist" aria-label="Filter columns">
        <button
          type="button"
          className={mobileTab === 'all' ? 'active' : ''}
          onClick={() => setMobileTab('all')}
        >
          All ({total})
        </button>
        <button
          type="button"
          className={mobileTab === 'todo' ? 'active' : ''}
          onClick={() => setMobileTab('todo')}
        >
          To Do ({todo.length})
        </button>
        <button
          type="button"
          className={mobileTab === 'done' ? 'active' : ''}
          onClick={() => setMobileTab('done')}
        >
          Done ({done.length})
        </button>
      </div>

      <div className="day-board">
        {/* TO DO COLUMN */}
        <section
          className={`board-column ${mobileTab === 'done' ? 'mobile-hidden' : ''}`}
          aria-label="To Do"
        >
          <div className="column-header">
            <div className="column-title-group">
              <h2 className="column-title">To Do</h2>
              <span className="count-badge">{todo.length}</span>
            </div>
          </div>

          {todo.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon" aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <h3>
                {done.length > 0
                  ? 'All clear for the day'
                  : 'Nothing planned yet'}
              </h3>
              <p>
                {done.length > 0
                  ? 'Everything you planned is resting peacefully in Done.'
                  : 'Add a one-off task or a daily routine above to get started.'}
              </p>
            </div>
          ) : (
            <div className="task-list">
              {todo.map((task) => {
                const cadence = formatRecurrenceLabel(
                  task.recurrenceType,
                  task.recurrenceInterval,
                  task.recurrenceDays,
                  task.recurrenceMonthDay
                );
                return (
                  <div
                    key={task.id}
                    className={`task-row ${dragId === task.id ? 'dragging' : ''} ${
                      dragOverId === task.id ? 'drag-over' : ''
                    }`}
                    draggable
                    onDragStart={() => setDragId(task.id)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverId !== task.id) setDragOverId(task.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverId === task.id) setDragOverId(null);
                    }}
                    onDrop={() => handleDrop(task.id)}
                    onDragEnd={() => {
                      setDragId(null);
                      setDragOverId(null);
                    }}
                  >
                    <button
                      type="button"
                      className="check-btn"
                      aria-label={`Mark "${task.title}" done`}
                      onClick={() => onToggleComplete(task)}
                    />
                    <div
                      className="task-content"
                      onClick={() => onEditTask(task)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onEditTask(task);
                        }
                      }}
                    >
                      <div className="task-title">{task.title}</div>
                      {task.notes && (
                        <div className="task-notes-preview">{task.notes}</div>
                      )}
                      <div className="task-meta">
                        {task.kind === 'repeating' && cadence && (
                          <span className="meta-pill cadence">↻ {cadence}</span>
                        )}
                        {task.rolledOverFrom && (
                          <span className="meta-pill rollover">
                            {formatRolloverBadge(task.rolledOverFrom, today)}
                          </span>
                        )}
                        {task.kind === 'one_off' && !task.rolloverIfMissed && (
                          <span className="meta-pill">Today only</span>
                        )}
                      </div>
                    </div>
                    <div className="task-actions">
                      {task.rolledOverFrom && (
                        <button
                          type="button"
                          className="mini-action-btn"
                          title="Dismiss this missed occurrence"
                          onClick={() => onSkipRolledOver(task)}
                        >
                          Skip
                        </button>
                      )}
                      <span
                        className="drag-handle"
                        title="Drag to reorder"
                        aria-hidden="true"
                      >
                        ⋮⋮
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* DONE COLUMN */}
        <section
          className={`board-column done-column ${mobileTab === 'todo' ? 'mobile-hidden' : ''}`}
          aria-label="Done"
        >
          <div className="column-header">
            <div className="column-title-group">
              <h2 className="column-title">Done</h2>
              <span className="count-badge">{done.length}</span>
            </div>
          </div>

          {done.length === 0 ? (
            <div className="empty-state">
              <p>
                Ticked tasks — including daily routines — move right here and stay done for the rest of the day.
              </p>
            </div>
          ) : (
            <div className="task-list">
              {done.map((task) => {
                const cadence = formatRecurrenceLabel(
                  task.recurrenceType,
                  task.recurrenceInterval,
                  task.recurrenceDays,
                  task.recurrenceMonthDay
                );
                const doneTime = formatTimeShort(task.completedAt);
                return (
                  <div key={task.id} className="task-row done-row">
                    <button
                      type="button"
                      className="check-btn checked"
                      aria-label={`Move "${task.title}" back to To Do`}
                      onClick={() => onToggleComplete(task)}
                    >
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                        <path
                          d="M3.5 8.5L6.5 11.5L12.5 4.5"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                    <div
                      className="task-content"
                      onClick={() => onEditTask(task)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onEditTask(task);
                        }
                      }}
                    >
                      <div className="task-title">{task.title}</div>
                      <div className="task-meta">
                        {task.kind === 'repeating' && cadence && (
                          <span className="meta-pill cadence">↻ {cadence}</span>
                        )}
                        {doneTime && (
                          <span className="meta-pill time">{doneTime}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
