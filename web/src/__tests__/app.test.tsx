import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DayTaskItem, RoutineSummary } from '../api/types';
import { DayBoard } from '../components/DayBoard';
import { HistoryView } from '../components/HistoryView';
import { RoutinesView } from '../components/RoutinesView';
import { SettingsModal } from '../components/SettingsModal';
import { TaskComposer } from '../components/TaskComposer';
import { TaskEditModal } from '../components/TaskEditModal';
import { WeekView } from '../components/WeekView';
import {
  addDays,
  formatRecurrenceLabel,
  formatRelativeDayLabel,
  formatRolloverBadge,
  getLogicalToday,
} from '../utils/dates';
import {
  getSoundEnabled,
  playPenCrossOutSound,
  setSoundEnabled,
} from '../utils/sound';

function makeDayTask(overrides: Partial<DayTaskItem> = {}): DayTaskItem {
  return {
    id: 'tsk_1',
    title: 'Sample task',
    notes: '',
    kind: 'one_off',
    scheduledDate: '2026-12-27',
    recurrenceType: null,
    recurrenceInterval: null,
    recurrenceDays: null,
    recurrenceMonthDay: null,
    rolloverIfMissed: true,
    sortOrder: 0,
    archivedAt: null,
    isDone: false,
    completedAt: null,
    rolledOverFrom: null,
    occurrenceDate: '2026-12-27',
    ...overrides,
  };
}

describe('date & night-owl helpers', () => {
  it('treats 2:30 AM as yesterday when dayResetHour is 4', () => {
    const lateNight = new Date(2026, 11, 28, 2, 30, 0);
    expect(getLogicalToday(4, lateNight)).toBe('2026-12-27');
  });

  it('flips to today once past dayResetHour', () => {
    const morning = new Date(2026, 11, 28, 4, 5, 0);
    expect(getLogicalToday(4, morning)).toBe('2026-12-28');
  });

  it('formats recurrence, relative day, and rollover labels cleanly', () => {
    expect(formatRecurrenceLabel('daily', null, null, null)).toBe('Daily');
    expect(formatRecurrenceLabel('weekdays', null, null, null)).toBe('Weekdays');
    expect(formatRecurrenceLabel('specific_days', null, [1, 3, 5], null)).toBe(
      'Mon · Wed · Fri'
    );
    expect(formatRecurrenceLabel('monthly_day', null, null, 1)).toBe('Monthly (1st)');
    expect(formatRecurrenceLabel('after_completion', 7, null, null)).toBe(
      '7 days after done'
    );
    expect(formatRelativeDayLabel('2026-12-27', '2026-12-27')).toBe('Today');
    expect(formatRelativeDayLabel('2026-12-28', '2026-12-27')).toBe('Tomorrow');
    expect(formatRelativeDayLabel('2026-12-26', '2026-12-27')).toBe('Yesterday');
    expect(formatRolloverBadge('2026-12-26', '2026-12-27')).toBe('From yesterday');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('TaskComposer rollover & repeating controls', () => {
  it('lets the user toggle rollover OFF per one-off task', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(
      <TaskComposer
        viewDate="2026-12-27"
        today="2026-12-27"
        defaultOneOffRollover={true}
        onCreate={onCreate}
      />
    );

    fireEvent.change(screen.getByLabelText('New task title'), {
      target: { value: 'Watch live stream' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Carry over if missed/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Watch live stream',
          kind: 'one_off',
          rolloverIfMissed: false,
        })
      )
    );
  });

  it('creates repeating tasks with flexible cadence (after_completion)', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(
      <TaskComposer
        viewDate="2026-12-27"
        today="2026-12-27"
        defaultOneOffRollover={true}
        onCreate={onCreate}
      />
    );

    fireEvent.change(screen.getByLabelText('New task title'), {
      target: { value: 'Water plants' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Repeating' }));
    expect(screen.getByRole('option', { name: 'Every X days' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'X days after done' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Repeat cadence'), {
      target: { value: 'after_completion' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Water plants',
          kind: 'repeating',
          recurrenceType: 'after_completion',
          recurrenceInterval: 3,
          rolloverIfMissed: true,
        })
      )
    );
  });
});

describe('DayBoard To Do & Done columns', () => {
  it('renders repeating tasks inside Done column and supports skipping rolled-over tasks', () => {
    const onToggleComplete = vi.fn().mockResolvedValue(undefined);
    const onSkipRolledOver = vi.fn().mockResolvedValue(undefined);

    const rolledTask = makeDayTask({
      id: 'tsk_1',
      title: 'Mail birthday card',
      scheduledDate: '2026-12-26',
      rolledOverFrom: '2026-12-26',
      occurrenceDate: '2026-12-26',
    });

    const doneRoutine = makeDayTask({
      id: 'tsk_2',
      title: 'Take vitamins',
      kind: 'repeating',
      recurrenceType: 'daily',
      rolloverIfMissed: false,
      isDone: true,
      completedAt: '2026-12-27T09:15:00Z',
    });

    render(
      <DayBoard
        board={{
          date: '2026-12-27',
          today: '2026-12-27',
          todo: [rolledTask],
          done: [doneRoutine],
        }}
        viewDate="2026-12-27"
        today="2026-12-27"
        loading={false}
        defaultOneOffRollover={true}
        onChangeDate={vi.fn()}
        onCreateTask={vi.fn()}
        onToggleComplete={onToggleComplete}
        onSkipRolledOver={onSkipRolledOver}
        onEditTask={vi.fn()}
        onReorderTodo={vi.fn()}
      />
    );

    const doneSection = screen.getByLabelText('Done');
    expect(doneSection).toHaveTextContent('Take vitamins');
    expect(doneSection).toHaveTextContent('Daily');

    expect(screen.getByText('From yesterday')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onSkipRolledOver).toHaveBeenCalledWith(rolledTask);

    fireEvent.click(screen.getByLabelText('Mark "Mail birthday card" done'));
    expect(onToggleComplete).toHaveBeenCalledWith(rolledTask);
  });
});

describe('WeekView (Next 7 Days planner)', () => {
  it('renders 7 days from Today, supports quick-add button, ticking, editing, and day jump', async () => {
    const onOpenDay = vi.fn();
    const onQuickAdd = vi.fn().mockResolvedValue(undefined);
    const onToggleComplete = vi.fn().mockResolvedValue(undefined);
    const onEditTask = vi.fn();
    const onChangeWeekStart = vi.fn();

    const taskToday = makeDayTask({
      id: 'tsk_w1',
      title: 'Morning stretch',
      kind: 'repeating',
      recurrenceType: 'daily',
    });

    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays('2026-12-27', i);
      return {
        date,
        todo: i === 0 ? [taskToday] : [],
        done: [],
      };
    });

    render(
      <WeekView
        week={{ start: '2026-12-27', today: '2026-12-27', days }}
        weekStart="2026-12-27"
        today="2026-12-27"
        loading={false}
        defaultOneOffRollover={true}
        onChangeWeekStart={onChangeWeekStart}
        onOpenDay={onOpenDay}
        onQuickAdd={onQuickAdd}
        onToggleComplete={onToggleComplete}
        onEditTask={onEditTask}
      />
    );

    // Clicking task title opens editor
    fireEvent.click(screen.getByText('Morning stretch'));
    expect(onEditTask).toHaveBeenCalledWith(taskToday);

    // Ticking inline toggles completion for that day
    fireEvent.click(screen.getByLabelText('Mark "Morning stretch" done on 2026-12-27'));
    expect(onToggleComplete).toHaveBeenCalledWith(taskToday, '2026-12-27');

    // Quick-add on Tomorrow using the visible '+' submit button
    fireEvent.change(screen.getByLabelText('Add task for 2026-12-28'), {
      target: { value: 'Call vet' },
    });
    fireEvent.click(screen.getByLabelText('Submit task for 2026-12-28'));
    await waitFor(() =>
      expect(onQuickAdd).toHaveBeenCalledWith({
        title: 'Call vet',
        kind: 'one_off',
        scheduledDate: '2026-12-28',
        rolloverIfMissed: true,
      })
    );

    // Clicking a day header opens that day
    fireEvent.click(screen.getByTitle(/Dec 28/i));
    expect(onOpenDay).toHaveBeenCalledWith('2026-12-28');

    // Next 7 days button shifts start date by +7
    fireEvent.click(screen.getByRole('button', { name: /Next 7 days/i }));
    expect(onChangeWeekStart).toHaveBeenCalledWith('2027-01-03');
  });
});

describe('RoutinesView & HistoryView', () => {
  it('lets you create, edit, pause, and resume routines directly', async () => {
    const onCreateRoutine = vi.fn().mockResolvedValue(undefined);
    const onEditTask = vi.fn();
    const onToggleArchive = vi.fn().mockResolvedValue(undefined);

    const activeRoutine: RoutineSummary = {
      task: makeDayTask({
        id: 'tsk_r1',
        title: 'Take vitamins',
        kind: 'repeating',
        recurrenceType: 'daily',
      }),
      dots: [{ date: '2026-12-27', status: 'completed' }],
      completedCount: 1,
      scheduledCount: 1,
      lastCompletedDate: '2026-12-27',
      nextDueDate: '2026-12-28',
    };

    const pausedRoutine: RoutineSummary = {
      task: makeDayTask({
        id: 'tsk_r2',
        title: 'Morning run',
        kind: 'repeating',
        recurrenceType: 'weekdays',
        archivedAt: '2026-12-20T08:00:00Z',
      }),
      dots: [],
      completedCount: 0,
      scheduledCount: 0,
      lastCompletedDate: null,
      nextDueDate: null,
    };

    render(
      <RoutinesView
        routines={[activeRoutine, pausedRoutine]}
        today="2026-12-27"
        defaultOneOffRollover={true}
        onCreateRoutine={onCreateRoutine}
        onEditTask={onEditTask}
        onToggleArchive={onToggleArchive}
      />
    );

    expect(screen.getByText('Active Routines (1)')).toBeInTheDocument();
    expect(screen.getByText('Paused Routines (1)')).toBeInTheDocument();

    // Add a new routine directly on the Routines tab
    fireEvent.change(screen.getByLabelText('New routine title'), {
      target: { value: 'Floss teeth' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Routine' }));
    await waitFor(() =>
      expect(onCreateRoutine).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Floss teeth',
          kind: 'repeating',
          recurrenceType: 'daily',
        })
      )
    );

    // Pause active routine & resume paused routine
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(onToggleArchive).toHaveBeenCalledWith(activeRoutine.task);

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(onToggleArchive).toHaveBeenCalledWith(pausedRoutine.task);
  });

  it('renders routine rhythm dots and completed logbook in HistoryView', () => {
    render(
      <HistoryView
        today="2026-12-27"
        history={{
          today: '2026-12-27',
          days: 30,
          routines: [
            {
              task: makeDayTask({
                id: 'tsk_h1',
                title: 'Read 10 pages',
                kind: 'repeating',
                recurrenceType: 'daily',
              }),
              dots: [{ date: '2026-12-27', status: 'completed' }],
              completedCount: 1,
              scheduledCount: 1,
              lastCompletedDate: '2026-12-27',
              nextDueDate: '2026-12-28',
            },
          ],
          logbook: [
            {
              date: '2026-12-27',
              entries: [
                {
                  taskId: 'tsk_h1',
                  title: 'Read 10 pages',
                  kind: 'repeating',
                  recurrenceType: 'daily',
                  completedDate: '2026-12-27',
                  completedAt: '2026-12-27T10:00:00Z',
                },
              ],
            },
          ],
        }}
      />
    );

    expect(screen.getByText('Routine Rhythm')).toBeInTheDocument();
    expect(screen.getByText('Completed Logbook')).toBeInTheDocument();
    expect(screen.getAllByText('Read 10 pages').length).toBeGreaterThanOrEqual(2);
  });
});

describe('TaskEditModal & SettingsModal', () => {
  it('saves updated task details and supports quick Tomorrow reschedule', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <TaskEditModal
        task={makeDayTask({ id: 'tsk_e1', title: 'Buy milk' })}
        today="2026-12-27"
        onClose={onClose}
        onSave={onSave}
        onDelete={onDelete}
      />
    );

    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Buy oat milk' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        'tsk_e1',
        expect.objectContaining({
          title: 'Buy oat milk',
          scheduledDate: '2026-12-28',
        })
      )
    );
  });

  it('updates night-owl reset hour and theme in SettingsModal', () => {
    const onUpdateSettings = vi.fn().mockResolvedValue(undefined);

    render(
      <SettingsModal
        displayName="Deem"
        settings={{
          dayResetHour: 4,
          theme: 'light',
          defaultOneOffRollover: true,
        }}
        onUpdateSettings={onUpdateSettings}
        onLogout={vi.fn()}
        onClose={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Appearance'), {
      target: { value: 'dark' },
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({ theme: 'dark' });

    fireEvent.change(screen.getByLabelText(/New day starts at/i), {
      target: { value: '2' },
    });
    expect(onUpdateSettings).toHaveBeenCalledWith({ dayResetHour: 2 });
  });
});

describe('pen cross-out sound effect', () => {
  it('synthesizes audio when enabled and respects mute preference', () => {
    const startSpy = vi.fn();
    const stopSpy = vi.fn();
    const fakeParam = {
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    };

    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      sampleRate = 44100;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createBuffer = (_ch: number, len: number) => ({
        getChannelData: () => new Float32Array(len),
      });
      createBufferSource = () => ({
        buffer: null,
        connect: vi.fn(),
        start: startSpy,
        stop: stopSpy,
      });
      createBiquadFilter = () => ({
        type: 'bandpass',
        frequency: fakeParam,
        Q: fakeParam,
        connect: vi.fn(),
      });
      createGain = () => ({
        gain: fakeParam,
        connect: vi.fn(),
      });
      createOscillator = () => ({
        type: 'triangle',
        frequency: fakeParam,
        connect: vi.fn(),
        start: startSpy,
        stop: stopSpy,
      });
    }

    const orig = window.AudioContext;
    (window as unknown as { AudioContext: typeof AudioContext }).AudioContext =
      FakeAudioContext as unknown as typeof AudioContext;

    try {
      setSoundEnabled(true);
      expect(getSoundEnabled()).toBe(true);
      expect(playPenCrossOutSound()).toBe(true);
      expect(startSpy).toHaveBeenCalledTimes(2); // paper-grain stroke + nib tap
      expect(stopSpy).toHaveBeenCalledTimes(2);

      startSpy.mockClear();
      setSoundEnabled(false);
      expect(getSoundEnabled()).toBe(false);
      expect(playPenCrossOutSound()).toBe(false);
      expect(startSpy).not.toHaveBeenCalled();

      // Force preview plays even when muted
      expect(playPenCrossOutSound(true)).toBe(true);
      expect(startSpy).toHaveBeenCalledTimes(2);
    } finally {
      setSoundEnabled(true);
      (window as unknown as { AudioContext: typeof AudioContext }).AudioContext = orig;
    }
  });
});
