import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api/client';
import type {
  AuthUser,
  CreateTaskPayload,
  DayBoardResponse,
  DayTaskItem,
  HistoryResponse,
  RoutineSummary,
  TaskRecord,
  UpdateTaskPayload,
  UserSettings,
  WeekResponse,
} from './api/types';
import { AuthScreen } from './components/AuthScreen';
import { DayBoard } from './components/DayBoard';
import { HistoryView } from './components/HistoryView';
import { RoutinesView } from './components/RoutinesView';
import { SettingsModal } from './components/SettingsModal';
import { TaskEditModal } from './components/TaskEditModal';
import { type AppView, TopBar } from './components/TopBar';
import { WeekView } from './components/WeekView';
import { addDays, getLogicalToday } from './utils/dates';
import { playPenCrossOutSound } from './utils/sound';

const DEFAULT_SETTINGS: UserSettings = {
  dayResetHour: 4,
  theme: 'system',
  defaultOneOffRollover: true,
};

interface ToastState {
  message: string;
  undo?: () => void;
}

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);

  const today = getLogicalToday(settings.dayResetHour);
  const [activeView, setActiveView] = useState<AppView>('day');
  const [viewDate, setViewDate] = useState<string>(() =>
    getLogicalToday(DEFAULT_SETTINGS.dayResetHour)
  );
  const [weekStart, setWeekStart] = useState<string>(() =>
    getLogicalToday(DEFAULT_SETTINGS.dayResetHour)
  );

  const [board, setBoard] = useState<DayBoardResponse | null>(null);
  const [week, setWeek] = useState<WeekResponse | null>(null);
  const [routines, setRoutines] = useState<RoutineSummary[]>([]);
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const [editingTask, setEditingTask] = useState<TaskRecord | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const showToast = useCallback((message: string, undo?: () => void) => {
    setToast({ message, undo });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Apply light/dark theme to documentElement
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved =
        settings.theme === 'system'
          ? mq?.matches
            ? 'dark'
            : 'light'
          : settings.theme;
      document.documentElement.setAttribute('data-theme', resolved);
    };
    apply();
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, [settings.theme]);

  // Check session on mount
  useEffect(() => {
    let active = true;
    api
      .me()
      .then((u) => {
        if (!active) return;
        setUser(u);
        if (u.settings) {
          setSettings(u.settings);
          const logical = getLogicalToday(u.settings.dayResetHour);
          setViewDate(logical);
          setWeekStart(logical);
        }
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
      })
      .finally(() => {
        if (active) setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshActiveView = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      if (activeView === 'day') {
        const res = await api.getDay(viewDate, today);
        setBoard(res);
      } else if (activeView === 'week') {
        const res = await api.getWeek(weekStart, today);
        setWeek(res);
      } else if (activeView === 'routines') {
        const res = await api.getRoutines(today, 14);
        setRoutines(res.routines);
      } else if (activeView === 'history') {
        const res = await api.getHistory(today, 30);
        setHistory(res);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
      } else {
        setErrorBanner(
          err instanceof Error ? err.message : 'Could not sync with server.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [activeView, today, user, viewDate, weekStart]);

  useEffect(() => {
    refreshActiveView();
  }, [refreshActiveView]);

  // Keyboard day navigation on Day view (ArrowLeft / ArrowRight / T)
  useEffect(() => {
    if (!user || activeView !== 'day' || editingTask || showSettings) return;
    function onKeyDown(e: KeyboardEvent) {
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA' ||
        document.activeElement?.tagName === 'SELECT'
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        setViewDate((d) => addDays(d, -1));
      } else if (e.key === 'ArrowRight' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        setViewDate((d) => addDays(d, 1));
      } else if (e.key.toLowerCase() === 't' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        setViewDate(today);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView, editingTask, showSettings, today, user]);

  async function handleAuthenticated(authed: AuthUser) {
    setUser(authed);
    try {
      const s = await api.getSettings();
      setSettings(s);
      const logical = getLogicalToday(s.dayResetHour);
      setViewDate(logical);
      setWeekStart(logical);
    } catch {
      // default settings are fine
    }
  }

  async function handleCreateTask(payload: CreateTaskPayload) {
    await api.createTask(payload);
    await refreshActiveView();
  }

  async function handleToggleComplete(task: DayTaskItem, targetDate = viewDate) {
    if (task.isDone) {
      await api.uncompleteTask(task.id, targetDate);
      await refreshActiveView();
      showToast(`Moved "${task.title}" back to To Do`);
    } else {
      // Play synchronously inside the user tap/click gesture for iOS Safari & Chrome support
      playPenCrossOutSound();
      await api.completeTask(task.id, targetDate);
      await refreshActiveView();
      showToast(`"${task.title}" moved to Done`, async () => {
        await api.uncompleteTask(task.id, targetDate);
        await refreshActiveView();
        setToast(null);
      });
    }
  }

  async function handleSkipRolledOver(task: DayTaskItem) {
    await api.skipOccurrence(task.id, task.occurrenceDate);
    await refreshActiveView();
    showToast(`Dismissed "${task.title}" for now`);
  }

  async function handleReorderTodo(orderedIds: string[]) {
    // Optimistically update board order
    setBoard((prev) => {
      if (!prev) return prev;
      const byId = new Map(prev.todo.map((t) => [t.id, t]));
      const reordered = orderedIds
        .map((id) => byId.get(id))
        .filter((t): t is DayTaskItem => Boolean(t));
      return { ...prev, todo: reordered };
    });
    await api.reorderTasks(orderedIds);
    await refreshActiveView();
  }

  async function handleSaveTask(id: string, payload: UpdateTaskPayload) {
    await api.updateTask(id, payload);
    await refreshActiveView();
    showToast('Task updated');
  }

  async function handleDeleteTask(id: string) {
    await api.deleteTask(id);
    await refreshActiveView();
    showToast('Task deleted');
  }

  async function handleToggleArchive(task: TaskRecord) {
    await api.updateTask(task.id, { archived: !task.archivedAt });
    await refreshActiveView();
    showToast(task.archivedAt ? 'Routine resumed' : 'Routine paused');
  }

  async function handleUpdateSettings(next: Partial<UserSettings>) {
    const saved = await api.updateSettings(next);
    const prevReset = settings.dayResetHour;
    setSettings(saved);
    if (next.dayResetHour !== undefined && next.dayResetHour !== prevReset) {
      const logical = getLogicalToday(saved.dayResetHour);
      setViewDate(logical);
      setWeekStart(logical);
    }
  }

  async function handleLogout() {
    await api.logout();
    setUser(null);
    setBoard(null);
    setWeek(null);
    setRoutines([]);
    setHistory(null);
    setShowSettings(false);
  }

  if (!authChecked) {
    return (
      <div className="auth-page">
        <div style={{ color: 'var(--ink-muted)', fontSize: '0.95rem' }}>
          Opening Deem&apos;s Todo…
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="app-shell">
      <TopBar
        displayName={user.displayName}
        activeView={activeView}
        onChangeView={setActiveView}
        onGoToday={() => {
          setViewDate(today);
          setWeekStart(today);
        }}
        onOpenSettings={() => setShowSettings(true)}
      />

      <main className="app-main">
        {errorBanner && (
          <div className="error-banner" role="alert">
            {errorBanner}
          </div>
        )}
        {activeView === 'day' && (
          <DayBoard
            board={board}
            viewDate={viewDate}
            today={today}
            loading={loading}
            defaultOneOffRollover={settings.defaultOneOffRollover}
            onChangeDate={setViewDate}
            onCreateTask={handleCreateTask}
            onToggleComplete={(t) => handleToggleComplete(t, viewDate)}
            onSkipRolledOver={handleSkipRolledOver}
            onEditTask={(t) => setEditingTask(t)}
            onReorderTodo={handleReorderTodo}
          />
        )}

        {activeView === 'week' && (
          <WeekView
            week={week}
            weekStart={weekStart}
            today={today}
            loading={loading}
            defaultOneOffRollover={settings.defaultOneOffRollover}
            onChangeWeekStart={setWeekStart}
            onOpenDay={(date) => {
              setViewDate(date);
              setActiveView('day');
            }}
            onQuickAdd={handleCreateTask}
            onToggleComplete={handleToggleComplete}
            onEditTask={(t) => setEditingTask(t)}
          />
        )}

        {activeView === 'routines' && (
          <RoutinesView
            routines={routines}
            today={today}
            defaultOneOffRollover={settings.defaultOneOffRollover}
            onCreateRoutine={handleCreateTask}
            onEditTask={(t) => setEditingTask(t)}
            onToggleArchive={handleToggleArchive}
          />
        )}

        {activeView === 'history' && (
          <HistoryView history={history} today={today} />
        )}
      </main>

      {editingTask && (
        <TaskEditModal
          task={editingTask}
          today={today}
          onClose={() => setEditingTask(null)}
          onSave={handleSaveTask}
          onDelete={handleDeleteTask}
        />
      )}

      {showSettings && (
        <SettingsModal
          displayName={user.displayName}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          onLogout={handleLogout}
          onClose={() => setShowSettings(false)}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.undo && (
            <button type="button" onClick={toast.undo}>
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
