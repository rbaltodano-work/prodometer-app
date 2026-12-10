// Wording and number formatting shared by every screen.
//
// Times are stated plainly ("last reported 20 minutes ago") rather than summarised into a
// status word, and a missing value is shown as missing, never as zero.

import type {
  AttentionReason,
  Cadence,
  Channel,
  ContextCategory,
  IsoDate,
  NotificationKind,
  Priority,
  ProgressMethod,
  ProjectStatus,
  SessionState,
  TaskStatus,
  Timestamp,
  ValueCategory,
} from '../domain/types';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function todayIso(now: number = Date.now()): IsoDate {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dayNumber(date: IsoDate): number {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

export function daysBetween(from: IsoDate, to: IsoDate): number {
  return dayNumber(to) - dayNumber(from);
}

/** "4 min ago", "3 h ago", "yesterday", "6 days ago", then the date. */
export function timeAgo(timestamp: Timestamp, now: number = Date.now()): string {
  const elapsed = Math.max(0, now - timestamp);
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  const days = daysBetween(todayIso(timestamp), todayIso(now));
  if (days <= 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return formatDate(todayIso(timestamp), now);
}

/** "16 Dec", with the year added when it is not the current one. */
export function formatDate(date: IsoDate, now: number = Date.now()): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const sameYear = y === new Date(now).getFullYear();
  return `${d} ${MONTHS[m - 1] ?? '?'}${sameYear ? '' : ` ${y}`}`;
}

export function formatDateTime(timestamp: Timestamp): string {
  const d = new Date(timestamp);
  return `${formatDate(todayIso(timestamp))}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function dueLabel(date: IsoDate, now: number = Date.now()): { text: string; overdue: boolean; soon: boolean } {
  const days = daysBetween(todayIso(now), date);
  if (days < 0) return { text: `Overdue ${-days}d`, overdue: true, soon: false };
  if (days === 0) return { text: 'Due today', overdue: false, soon: true };
  if (days <= 7) return { text: `Due in ${days}d`, overdue: false, soon: true };
  return { text: `Due ${formatDate(date, now)}`, overdue: false, soon: false };
}

/** Money is held in minor units. Whole amounts are shown without decimals. */
export function formatMoney(minor: number, currency: string): string {
  const whole = minor % 100 === 0;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(whole ? 0 : 2)} ${currency}`;
  }
}

export function formatHours(hundredths: number): string {
  const hours = hundredths / 100;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}

/** Parses what a person types into a money field ("1,200.50") into minor units. */
export function parseMoney(text: string): number | null {
  const cleaned = text.replace(/[,\s$]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole = '0', fraction = ''] = cleaned.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  backlog: 'Backlog',
  todo: 'To Do',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
};

export const PRIORITY_LABEL: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planning: 'Planning',
  active: 'Active',
  on_hold: 'On hold',
  maintenance: 'Maintenance',
  completed: 'Completed',
  archived: 'Archived',
};

export const PROGRESS_METHOD_LABEL: Record<ProgressMethod, string> = {
  manual: 'Entered by hand',
  milestones: 'Milestones, weighted',
  tasks: 'Share of current tasks done',
};

export const SESSION_STATE_LABEL: Record<SessionState, string> = {
  idle: 'Idle',
  working: 'Working',
  blocked: 'Blocked',
  awaiting_review: 'Awaiting review',
  completed: 'Completed',
  stale: 'Stale',
  ended: 'Ended',
};

export const CONTEXT_CATEGORY_LABEL: Record<ContextCategory, string> = { persistent: 'Persistent', working: 'Working', historical: 'Historical' };

export const CONTEXT_CATEGORY_HELP: Record<ContextCategory, string> = {
  persistent: 'Standing facts and rules. An agent can only propose a change; you approve it.',
  working: 'Current focus and handoff notes. Expected to change often.',
  historical: 'Decisions and what happened. Never edited once written.',
};

export const CHANNEL_LABEL: Record<Channel, string> = { in_person: 'In person', email: 'Email', chat: 'Chat', phone: 'Phone', meeting: 'Meeting', other: 'Other' };

export const VALUE_CATEGORY_LABEL: Record<ValueCategory, string> = {
  vendor_quote: 'Vendor quote',
  recurring_vendor_cost: 'Recurring vendor cost',
  implementation_cost: 'Implementation cost',
  internal_maintenance_cost: 'Internal maintenance cost',
  actual_internal_expense: 'Actual internal expense',
  cost_avoidance: 'Cost avoidance',
  savings: 'Savings',
  revenue: 'Revenue',
  hours_saved: 'Hours saved',
  operational_improvement: 'Operational improvement',
};

export const CADENCE_LABEL: Record<Cadence, string> = { one_time: 'One time', monthly: 'Every month', annual: 'Every year' };

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  context_approval: 'Context approval',
  task_review: 'Task review',
  agent_blocker: 'Blocker',
  stale_claim: 'Stale claim',
  scope_overlap: 'Scope overlap',
  deadline: 'Deadline',
  integration_problem: 'Integration',
  github: 'GitHub',
  document_changed: 'Document changed',
  manual_request: 'Request',
};

export function reasonLabel(reason: AttentionReason): string {
  switch (reason.kind) {
    case 'awaiting_review':
      return 'Awaiting review';
    case 'blocked':
      return 'Blocked';
    case 'overdue':
      return `Overdue ${reason.days}d`;
    case 'urgent':
      return 'Urgent';
    case 'due_soon':
      return reason.days === 0 ? 'Due today' : `Due in ${reason.days}d`;
    case 'high_priority':
      return 'High';
  }
}

export function reasonTone(reason: AttentionReason): 'review' | 'blocked' | 'attention' | 'plain' {
  switch (reason.kind) {
    case 'awaiting_review':
      return 'review';
    case 'blocked':
      return 'blocked';
    case 'overdue':
    case 'urgent':
      return 'attention';
    case 'due_soon':
    case 'high_priority':
      return 'plain';
  }
}

export const SOURCE_LABEL = { human: 'You', agent: 'Agent', integration: 'Integration', system: 'Prodometer' } as const;

export function plural(count: number, one: string, many: string = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
