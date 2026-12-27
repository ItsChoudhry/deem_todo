export type TaskKind = 'one_off' | 'repeating';

export type RecurrenceType =
  | 'daily'
  | 'weekdays'
  | 'specific_days'
  | 'every_n_days'
  | 'monthly_day'
  | 'after_completion';

export interface UserSettings {
  dayResetHour: number;
  theme: 'light' | 'dark' | 'system';
  defaultOneOffRollover: boolean;
}

export interface AuthUser {
  authenticated: boolean;
  userId: string;
  displayName: string;
  settings?: UserSettings;
}

export interface TaskRecord {
  id: string;
  userId?: string;
  title: string;
  notes: string;
  kind: TaskKind;
  scheduledDate: string;
  recurrenceType: RecurrenceType | null;
  recurrenceInterval: number | null;
  recurrenceDays: number[] | null;
  recurrenceMonthDay: number | null;
  rolloverIfMissed: boolean;
  sortOrder: number;
  archivedAt: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface DayTaskItem extends TaskRecord {
  isDone: boolean;
  completedAt: string | null;
  rolledOverFrom: string | null;
  occurrenceDate: string;
}

export interface DayBoardResponse {
  date: string;
  today: string;
  todo: DayTaskItem[];
  done: DayTaskItem[];
}

export interface WeekDaySummary {
  date: string;
  todo: DayTaskItem[];
  done: DayTaskItem[];
}

export interface WeekResponse {
  start: string;
  today: string;
  days: WeekDaySummary[];
}

export interface ConsistencyDot {
  date: string;
  status: 'completed' | 'missed' | 'today_pending' | 'not_scheduled';
}

export interface RoutineSummary {
  task: TaskRecord;
  dots: ConsistencyDot[];
  completedCount: number;
  scheduledCount: number;
  lastCompletedDate: string | null;
  nextDueDate: string | null;
}

export interface LogbookEntry {
  taskId: string;
  title: string;
  kind: TaskKind;
  recurrenceType: RecurrenceType | null;
  completedDate: string;
  completedAt: string;
}

export interface LogbookDayGroup {
  date: string;
  entries: LogbookEntry[];
}

export interface HistoryResponse {
  today: string;
  days: number;
  routines: RoutineSummary[];
  logbook: LogbookDayGroup[];
}

export interface CreateTaskPayload {
  title: string;
  notes?: string;
  kind: TaskKind;
  scheduledDate: string;
  recurrenceType?: RecurrenceType | null;
  recurrenceInterval?: number | null;
  recurrenceDays?: number[] | null;
  recurrenceMonthDay?: number | null;
  rolloverIfMissed?: boolean;
}

export interface UpdateTaskPayload {
  title?: string;
  notes?: string;
  kind?: TaskKind;
  scheduledDate?: string;
  recurrenceType?: RecurrenceType | null;
  recurrenceInterval?: number | null;
  recurrenceDays?: number[] | null;
  recurrenceMonthDay?: number | null;
  rolloverIfMissed?: boolean;
  archived?: boolean;
}
