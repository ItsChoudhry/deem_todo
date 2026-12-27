import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DayBoard } from '../components/DayBoard';
import { TaskComposer } from '../components/TaskComposer';
import { formatRecurrenceLabel, getLogicalToday } from '../utils/dates';

describe('date & night-owl helpers', () => {
  it('treats 2:30 AM as yesterday when dayResetHour is 4', () => {
    const lateNight = new Date(2026, 11, 28, 2, 30, 0); // Dec 28 02:30 local
    expect(getLogicalToday(4, lateNight)).toBe('2026-12-27');
  });

  it('flips to today once past dayResetHour', () => {
    const morning = new Date(2026, 11, 28, 4, 5, 0); // Dec 28 04:05 local
    expect(getLogicalToday(4, morning)).toBe('2026-12-28');
  });

  it('formats recurrence labels cleanly', () => {
    expect(formatRecurrenceLabel('daily', null, null, null)).toBe('Daily');
    expect(formatRecurrenceLabel('specific_days', null, [1, 3, 5], null)).toBe(
      'Mon · Wed · Fri'
    );
    expect(formatRecurrenceLabel('after_completion', 7, null, null)).toBe(
      '7 days after done'
    );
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

  it('creates repeating tasks with flexible cadence', async () => {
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
      target: { value: 'Take vitamins' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Repeating' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Take vitamins',
          kind: 'repeating',
          recurrenceType: 'daily',
        })
      )
    );
  });
});

describe('DayBoard To Do & Done columns', () => {
  it('renders repeating tasks inside Done column when completed today', async () => {
    const onToggleComplete = vi.fn().mockResolvedValue(undefined);

    render(
      <DayBoard
        board={{
          date: '2026-12-27',
          today: '2026-12-27',
          todo: [
            {
              id: 'tsk_1',
              title: 'Buy groceries',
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
            },
          ],
          done: [
            {
              id: 'tsk_2',
              title: 'Take vitamins',
              notes: '',
              kind: 'repeating',
              scheduledDate: '2026-12-27',
              recurrenceType: 'daily',
              recurrenceInterval: null,
              recurrenceDays: null,
              recurrenceMonthDay: null,
              rolloverIfMissed: false,
              sortOrder: 1,
              archivedAt: null,
              isDone: true,
              completedAt: '2026-12-27T09:15:00Z',
              rolledOverFrom: null,
              occurrenceDate: '2026-12-27',
            },
          ],
        }}
        viewDate="2026-12-27"
        today="2026-12-27"
        loading={false}
        defaultOneOffRollover={true}
        onChangeDate={vi.fn()}
        onCreateTask={vi.fn()}
        onToggleComplete={onToggleComplete}
        onSkipRolledOver={vi.fn()}
        onEditTask={vi.fn()}
        onReorderTodo={vi.fn()}
      />
    );

    const doneSection = screen.getByLabelText('Done');
    expect(doneSection).toHaveTextContent('Take vitamins');
    expect(doneSection).toHaveTextContent('Daily');

    fireEvent.click(screen.getByLabelText('Mark "Buy groceries" done'));
    expect(onToggleComplete).toHaveBeenCalledTimes(1);
  });
});
