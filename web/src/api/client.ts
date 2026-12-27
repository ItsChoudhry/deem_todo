import type {
  AuthUser,
  CreateTaskPayload,
  DayBoardResponse,
  HistoryResponse,
  RoutineSummary,
  TaskRecord,
  UpdateTaskPayload,
  UserSettings,
  WeekResponse,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const msg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg);
  }
  return parsed as T;
}

export const api = {
  me: () => request<AuthUser>('/auth/me'),
  register: (name: string, pin: string) =>
    request<AuthUser>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, pin }),
    }),
  login: (name: string, pin: string) =>
    request<AuthUser>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ name, pin }),
    }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  changePin: (currentPin: string, newPin: string) =>
    request<{ ok: boolean }>('/auth/pin', {
      method: 'POST',
      body: JSON.stringify({ currentPin, newPin }),
    }),

  getSettings: () => request<UserSettings>('/settings'),
  updateSettings: (payload: Partial<UserSettings>) =>
    request<UserSettings>('/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getDay: (date: string, today: string) =>
    request<DayBoardResponse>(
      `/day?date=${encodeURIComponent(date)}&today=${encodeURIComponent(today)}`
    ),
  getWeek: (start: string, today: string) =>
    request<WeekResponse>(
      `/week?start=${encodeURIComponent(start)}&today=${encodeURIComponent(today)}`
    ),
  getRoutines: (today: string, days = 14) =>
    request<{ routines: RoutineSummary[] }>(
      `/routines?today=${encodeURIComponent(today)}&days=${days}`
    ),
  getHistory: (today: string, days = 30) =>
    request<HistoryResponse>(
      `/history?today=${encodeURIComponent(today)}&days=${days}`
    ),

  createTask: (payload: CreateTaskPayload) =>
    request<TaskRecord>('/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateTask: (id: string, payload: UpdateTaskPayload) =>
    request<TaskRecord>(`/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteTask: (id: string) =>
    request<{ ok: boolean }>(`/tasks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  reorderTasks: (taskIds: string[]) =>
    request<{ ok: boolean }>('/tasks/reorder', {
      method: 'PUT',
      body: JSON.stringify({ taskIds }),
    }),
  completeTask: (id: string, date: string) =>
    request<{ ok: boolean; completedAt: string }>(
      `/tasks/${encodeURIComponent(id)}/complete`,
      {
        method: 'POST',
        body: JSON.stringify({ date }),
      }
    ),
  uncompleteTask: (id: string, date: string) =>
    request<{ ok: boolean }>(
      `/tasks/${encodeURIComponent(id)}/complete?date=${encodeURIComponent(date)}`,
      {
        method: 'DELETE',
      }
    ),
  skipOccurrence: (id: string, occurrenceDate: string) =>
    request<{ ok: boolean }>(`/tasks/${encodeURIComponent(id)}/skip`, {
      method: 'POST',
      body: JSON.stringify({ occurrenceDate }),
    }),
};
