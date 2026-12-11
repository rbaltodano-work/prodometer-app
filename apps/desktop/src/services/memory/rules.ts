// Rules for the in-browser stand-in backend.
//
// These are line-for-line ports of crates/prodometer-core/src/domain (date, rank, attention,
// progress, value, agent, scope, report). The Rust versions are the real ones; these exist so the
// stand-in behaves the same way, and so the shared test cases can run before the native
// toolchain is available. If a rule changes, change the Rust first and port it here.

import type {
  AttentionReason,
  ByCertainty,
  Cadence,
  CurrencySummary,
  IsoDate,
  OtherWorkKind,
  Priority,
  Progress,
  ProgressMethod,
  ScopeOverlap,
  SessionState,
  TaskStatus,
  ValueEntry,
} from '../../domain/types';

// ---- Dates ----------------------------------------------------------------

const MILLIS_PER_DAY = 86_400_000;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export interface DateParts {
  year: number;
  month: number;
  day: number;
}

/** Parses strict `YYYY-MM-DD`; anything else is `null`. */
export function parseDate(text: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function isValidDate(text: string): boolean {
  return parseDate(text) !== null;
}

function formatDate({ year, month, day }: DateParts): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function mustParse(date: IsoDate): DateParts {
  const parts = parseDate(date);
  if (!parts) throw new RangeError(`not a date: ${date}`);
  return parts;
}

export function daysSinceEpoch(date: IsoDate): number {
  const { year, month, day } = mustParse(date);
  return Math.round(Date.UTC(year, month - 1, day) / MILLIS_PER_DAY);
}

export function dateFromDays(days: number): IsoDate {
  const d = new Date(days * MILLIS_PER_DAY);
  return formatDate({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() });
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysUntil(from: IsoDate, to: IsoDate): number {
  return daysSinceEpoch(to) - daysSinceEpoch(from);
}

/** The local calendar date of a timestamp. Due dates are compared in the user's own day. */
export function localDate(timestamp: number): IsoDate {
  const d = new Date(timestamp);
  return formatDate({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() });
}

/** `months` calendar months later, clamping the day to the target month's length. */
export function plusMonths(date: IsoDate, months: number): IsoDate {
  const { year, month, day } = mustParse(date);
  const zeroBased = month - 1 + months;
  const y = year + Math.floor(zeroBased / 12);
  const m = (zeroBased % 12) + 1;
  return formatDate({ year: y, month: m, day: Math.min(day, daysInMonth(y, m)) });
}

// ---- Board ordering keys --------------------------------------------------

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

export function isValidRank(key: string): boolean {
  return key.length > 0 && !key.endsWith('0') && [...key].every((c) => DIGITS.includes(c));
}

function midpoint(lo: string, hi: string | null): string {
  if (hi !== null) {
    let shared = 0;
    while (shared < hi.length && (lo[shared] ?? DIGITS[0]) === hi[shared]) shared++;
    if (shared > 0) {
      const hiRest = hi.slice(shared);
      return hi.slice(0, shared) + midpoint(lo.slice(shared), hiRest.length === 0 ? null : hiRest);
    }
  }
  const loDigit = lo.length > 0 ? DIGITS.indexOf(lo[0]!) : 0;
  const hiDigit = hi !== null && hi.length > 0 ? DIGITS.indexOf(hi[0]!) : BASE;
  if (hiDigit > loDigit + 1) {
    return DIGITS[Math.floor((loDigit + hiDigit) / 2)]!;
  }
  if (hi !== null && hi.length > 1) return hi[0]!;
  return DIGITS[loDigit]! + midpoint(lo.slice(1), null);
}

/**
 * A key that sorts strictly between `before` and `after`. `null` for `before` means the
 * start of the column; `null` for `after` means the end.
 */
export function rankBetween(before: string | null, after: string | null): string {
  for (const key of [before, after]) {
    if (key !== null && !isValidRank(key)) throw new RangeError('not a valid ordering key');
  }
  if (before !== null && after !== null && before >= after) {
    throw new RangeError('`after` must sort after `before`');
  }
  return midpoint(before ?? '', after);
}

// ---- Attention ------------------------------------------------------------

export const DUE_SOON_DAYS = 7;

export function reasonWeight(reason: AttentionReason): number {
  switch (reason.kind) {
    case 'awaiting_review':
      return 50;
    case 'blocked':
      return 45;
    case 'overdue':
      return 40 + Math.min(Math.max(reason.days, 0), 20);
    case 'urgent':
      return 35;
    case 'due_soon':
      return 25 - 2 * Math.min(Math.max(reason.days, 0), DUE_SOON_DAYS);
    case 'high_priority':
      return 15;
  }
}

export interface AttentionInput {
  status: TaskStatus;
  priority: Priority;
  dueDate: IsoDate | null;
  isBlocked: boolean;
}

/** `null` when the task is done or nothing about it is pressing. */
export function assessAttention(task: AttentionInput, today: IsoDate): { score: number; reasons: AttentionReason[] } | null {
  if (task.status === 'done') return null;
  const reasons: AttentionReason[] = [];
  if (task.status === 'in_review') reasons.push({ kind: 'awaiting_review' });
  if (task.isBlocked) reasons.push({ kind: 'blocked' });
  if (task.dueDate) {
    const days = daysUntil(today, task.dueDate);
    if (days < 0) reasons.push({ kind: 'overdue', days: -days });
    else if (days <= DUE_SOON_DAYS) reasons.push({ kind: 'due_soon', days });
  }
  if (task.priority === 'urgent') reasons.push({ kind: 'urgent' });
  else if (task.priority === 'high') reasons.push({ kind: 'high_priority' });
  if (reasons.length === 0) return null;
  reasons.sort((a, b) => reasonWeight(b) - reasonWeight(a));
  return { score: reasons.reduce((sum, r) => sum + reasonWeight(r), 0), reasons };
}

const PRIORITY_ORDER: Record<Priority, number> = { low: 0, medium: 1, high: 2, urgent: 3 };

/** Highest score first, then earlier due date, then higher priority. */
export function compareAttention(
  a: { score: number; dueDate: IsoDate | null; priority: Priority },
  b: { score: number; dueDate: IsoDate | null; priority: Priority },
): number {
  if (a.score !== b.score) return b.score - a.score;
  if (a.dueDate !== b.dueDate) {
    if (a.dueDate === null) return 1;
    if (b.dueDate === null) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  return PRIORITY_ORDER[b.priority] - PRIORITY_ORDER[a.priority];
}

// ---- Progress -------------------------------------------------------------

export interface ProgressInputs {
  manualPercent: number | null;
  milestones: Array<{ weight: number; completed: boolean }>;
  tasksTotal: number;
  tasksDone: number;
}

/** Rounds down, so a project reads 100% only when everything counted is complete. */
function ratioPercent(done: number, total: number): number {
  return Math.floor((Math.min(done, total) * 100) / total);
}

export function computeProgress(method: ProgressMethod, inputs: ProgressInputs): Progress {
  switch (method) {
    case 'manual':
      return inputs.manualPercent === null
        ? { percent: null, method, basis: 'No progress entered yet' }
        : { percent: Math.min(inputs.manualPercent, 100), method, basis: 'Entered manually' };
    case 'milestones': {
      const total = inputs.milestones.reduce((sum, m) => sum + m.weight, 0);
      if (total === 0) return { percent: null, method, basis: 'No milestones defined yet' };
      const done = inputs.milestones.filter((m) => m.completed).reduce((sum, m) => sum + m.weight, 0);
      const completed = inputs.milestones.filter((m) => m.completed).length;
      const weighted = inputs.milestones.some((m) => m.weight !== 1);
      return {
        percent: ratioPercent(done, total),
        method,
        basis: `${completed} of ${inputs.milestones.length} milestones complete${weighted ? ', weighted' : ''}`,
      };
    }
    case 'tasks': {
      if (inputs.tasksTotal === 0) return { percent: null, method, basis: 'No tasks yet' };
      const done = Math.min(inputs.tasksDone, inputs.tasksTotal);
      return {
        percent: ratioPercent(done, inputs.tasksTotal),
        method,
        basis: `${done} of ${inputs.tasksTotal} current tasks done; not an estimate of total project completion`,
      };
    }
  }
}

// ---- Business value -------------------------------------------------------

export interface Horizon {
  start: IsoDate;
  end: IsoDate;
}

const MAX_MONTHS = 12 * 200;

// Amounts are integers in minor units. BigInt keeps the arithmetic exact for any amount.
function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  const n = 2n * numerator + denominator;
  const d = 2n * denominator;
  const q = n / d;
  return n % d < 0n ? q - 1n : q;
}

function yearTotal(amount: bigint, months: bigint, cadence: Cadence): bigint {
  if (cadence === 'monthly') return amount * months;
  if (cadence === 'annual') return roundHalfUpDiv(amount * months, 12n);
  return 0n;
}

function toSafeNumber(value: bigint): number {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > max) return Number.MAX_SAFE_INTEGER;
  if (value < -max) return -Number.MAX_SAFE_INTEGER;
  return Number(value);
}

/**
 * Total of one amount over the horizon. One-time amounts count in full when dated inside
 * it (or undated). Recurring amounts accrue per whole month counted from the entry's start;
 * escalation compounds yearly from that start and each year's amount is rounded to the
 * minor unit.
 */
export function totalOver(
  amount: number,
  cadence: Cadence,
  escalationBps: number,
  periodStart: IsoDate | null,
  periodEnd: IsoDate | null,
  horizon: Horizon,
): number {
  if (horizon.end < horizon.start) return 0;
  if (cadence === 'one_time') {
    return periodStart !== null && (periodStart < horizon.start || periodStart > horizon.end) ? 0 : amount;
  }
  const anchor = periodStart ?? horizon.start;
  const windowStart = anchor > horizon.start ? anchor : horizon.start;
  const lastDay = periodEnd !== null && periodEnd < horizon.end ? periodEnd : horizon.end;
  const windowEndExclusive = dateFromDays(daysSinceEpoch(lastDay) + 1);
  if (windowEndExclusive <= windowStart) return 0;

  const factor = 10_000n + BigInt(Math.max(escalationBps, -10_000));
  let yearlyAmount = BigInt(Math.trunc(amount));
  let total = 0n;
  let monthsThisYear = 0n;

  for (let index = 0; index < MAX_MONTHS; index++) {
    if (index > 0 && index % 12 === 0) {
      total += yearTotal(yearlyAmount, monthsThisYear, cadence);
      monthsThisYear = 0n;
      yearlyAmount = roundHalfUpDiv(yearlyAmount * factor, 10_000n);
    }
    const monthStart = plusMonths(anchor, index);
    if (monthStart >= windowEndExclusive) break;
    const monthEndExclusive = plusMonths(anchor, index + 1);
    if (monthStart >= windowStart && monthEndExclusive <= windowEndExclusive) monthsThisYear += 1n;
  }
  total += yearTotal(yearlyAmount, monthsThisYear, cadence);
  return toSafeNumber(total);
}

type ValueFacts = Pick<
  ValueEntry,
  'category' | 'certainty' | 'amountMinor' | 'currency' | 'hoursHundredths' | 'cadence' | 'escalationBps' | 'periodStart' | 'periodEnd'
>;

const emptyBucket = (): ByCertainty => ({ projected: 0, verified: 0 });

export function summarizeValue(
  entries: ValueFacts[],
  horizon: Horizon,
): { byCurrency: Record<string, CurrencySummary>; hoursSavedHundredths: ByCertainty; operationalImprovements: number } {
  const byCurrency: Record<string, CurrencySummary> = {};
  const hours = emptyBucket();
  let improvements = 0;

  for (const entry of entries) {
    const total = (amount: number) =>
      totalOver(amount, entry.cadence, entry.escalationBps, entry.periodStart, entry.periodEnd, horizon);

    if (entry.category === 'operational_improvement') {
      improvements += 1;
      continue;
    }
    if (entry.category === 'hours_saved') {
      if (entry.hoursHundredths !== null) hours[entry.certainty] += total(entry.hoursHundredths);
      continue;
    }
    if (entry.amountMinor === null) continue;
    const amount = total(entry.amountMinor);
    const bucket = (byCurrency[entry.currency] ??= {
      savings: emptyBucket(),
      costAvoidance: emptyBucket(),
      revenue: emptyBucket(),
      costs: emptyBucket(),
      vendorReference: 0,
      projectedBenefit: 0,
      verifiedBenefit: 0,
    });
    switch (entry.category) {
      case 'vendor_quote':
      case 'recurring_vendor_cost':
        bucket.vendorReference += amount;
        break;
      case 'implementation_cost':
      case 'internal_maintenance_cost':
      case 'actual_internal_expense':
        bucket.costs[entry.certainty] += amount;
        break;
      case 'cost_avoidance':
        bucket.costAvoidance[entry.certainty] += amount;
        break;
      case 'savings':
        bucket.savings[entry.certainty] += amount;
        break;
      case 'revenue':
        bucket.revenue[entry.certainty] += amount;
        break;
    }
  }
  // Projected and verified benefits are totalled separately and never combined.
  for (const bucket of Object.values(byCurrency)) {
    bucket.projectedBenefit = bucket.savings.projected + bucket.costAvoidance.projected + bucket.revenue.projected;
    bucket.verifiedBenefit = bucket.savings.verified + bucket.costAvoidance.verified + bucket.revenue.verified;
  }
  return { byCurrency, hoursSavedHundredths: hours, operationalImprovements: improvements };
}

// ---- Agent sessions -------------------------------------------------------

export const DEFAULT_STALE_AFTER_MILLIS = 15 * 60 * 1000;

export type ReportedStatus = 'idle' | 'working' | 'blocked' | 'awaiting_review' | 'completed';

/** Handed-over work (awaiting review, completed) does not go stale; quiet work does. */
export function deriveSessionState(
  reported: ReportedStatus,
  lastSeenAt: number,
  endedAt: number | null,
  now: number,
  staleAfterMillis: number = DEFAULT_STALE_AFTER_MILLIS,
): SessionState {
  if (endedAt !== null) return 'ended';
  const expectsReports = reported === 'idle' || reported === 'working' || reported === 'blocked';
  if (expectsReports && now - lastSeenAt > staleAfterMillis) return 'stale';
  return reported;
}

export function isActiveState(state: SessionState): boolean {
  return state === 'working' || state === 'blocked' || state === 'awaiting_review';
}

// ---- Scope overlap --------------------------------------------------------

/** Repository-relative segments. Throws for absolute paths and any `..` segment. */
export function normalizeScope(pattern: string): string[] {
  const trimmed = pattern.trim();
  if (trimmed.length === 0) throw new RangeError('path must not be empty');
  const unified = trimmed.replaceAll('\\', '/');
  if (unified.startsWith('/') || unified[1] === ':') throw new RangeError('path must be relative to the repository root');
  const segments: string[] = [];
  for (const segment of unified.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') throw new RangeError('path must not contain `..`');
    segments.push(segment);
  }
  while (segments.at(-1) === '*' || segments.at(-1) === '**') segments.pop();
  return segments;
}

export interface DeclaredScope {
  sessionId: string;
  repositoryId: string | null;
  segments: string[];
}

function contains(a: string[], b: string[]): boolean {
  const shorter = Math.min(a.length, b.length);
  for (let i = 0; i < shorter; i++) {
    if (a[i]!.toLowerCase() !== b[i]!.toLowerCase()) return false;
  }
  return true;
}

/** Advisory only: compares what sessions declared, not what they edit. */
export function findOverlaps(scopes: DeclaredScope[]): ScopeOverlap[] {
  const overlaps: ScopeOverlap[] = [];
  scopes.forEach((a, i) => {
    for (const b of scopes.slice(i + 1)) {
      if (a.sessionId === b.sessionId) continue;
      let certainty: ScopeOverlap['certainty'];
      if (a.repositoryId !== null && b.repositoryId !== null) {
        if (a.repositoryId !== b.repositoryId) continue;
        certainty = 'declared';
      } else {
        certainty = 'possible';
      }
      if (!contains(a.segments, b.segments)) continue;
      const specific = a.segments.length >= b.segments.length ? a.segments : b.segments;
      const [first, second] = a.sessionId <= b.sessionId ? [a.sessionId, b.sessionId] : [b.sessionId, a.sessionId];
      const overlap: ScopeOverlap = { firstSessionId: first, secondSessionId: second, path: specific.join('/'), certainty };
      const seen = overlaps.some(
        (o) =>
          o.firstSessionId === overlap.firstSessionId &&
          o.secondSessionId === overlap.secondSessionId &&
          o.path === overlap.path &&
          o.certainty === overlap.certainty,
      );
      if (!seen) overlaps.push(overlap);
    }
  });
  return overlaps;
}

/** Does a declared scope contain `path`? The empty scope is the whole repository (scope.rs `covers`). */
export function coversScope(scope: string[], path: string): boolean {
  const segments = path.split('/').filter((s) => s !== '' && s !== '.');
  return scope.length <= segments.length && scope.every((s, i) => s.toLowerCase() === segments[i]!.toLowerCase());
}

/**
 * The changed paths that none of the scopes declared for `repositoryId` contains; a scope
 * naming no repository counts for every one (scope.rs `outside_scopes`). Advisory.
 */
export function outsideScopes(paths: string[], scopes: DeclaredScope[], repositoryId: string | null): string[] {
  const relevant = scopes.filter((s) => s.repositoryId === null || repositoryId === null || s.repositoryId === repositoryId);
  return paths.filter((p) => !relevant.some((s) => coversScope(s.segments, p)));
}

// ---- Progress reports (domain/report.rs) ------------------------------------

export interface ReportPeriod {
  start: IsoDate;
  end: IsoDate;
  from: number;
  to: number;
}

/**
 * Checks a requested period. `from` and `to` are unix milliseconds, both included; `to` is
 * brought back to `now` when it is later, so a range ending today runs to the minute.
 */
export function checkPeriod(start: string, end: string, from: number, to: number, now: number): ReportPeriod | { field: 'start' | 'end'; reason: string } {
  if (!isValidDate(start)) return { field: 'start', reason: 'Choose a start date.' };
  if (!isValidDate(end)) return { field: 'end', reason: 'Choose an end date.' };
  if (end < start) return { field: 'end', reason: 'The end date is before the start date.' };
  if (from > to) return { field: 'end', reason: 'The end of the range is before its start.' };
  if (from > now) return { field: 'start', reason: 'The range starts in the future.' };
  return { start, end, from, to: Math.min(to, now) };
}

export type Counted = { kind: 'task_completed' } | { kind: 'milestone_completed' } | { kind: 'other'; work: OtherWorkKind };

/**
 * How an entry of the person's own activity counts in a report, by its type; `null` for
 * entries a report does not count (status changes, blocking, reopening and the like).
 */
export function classifyEvent(eventType: string): Counted | null {
  switch (eventType) {
    case 'task.completed':
    case 'task.approved':
      return { kind: 'task_completed' };
    case 'milestone.completed':
      return { kind: 'milestone_completed' };
    case 'task.created':
      return { kind: 'other', work: 'tasks_created' };
    case 'context.created':
    case 'context.updated':
    case 'context.document_added':
    case 'context.document_saved':
      return { kind: 'other', work: 'context_edited' };
    case 'context.proposal_approved':
    case 'context.proposal_rejected':
      return { kind: 'other', work: 'proposals_decided' };
    case 'communication.recorded':
      return { kind: 'other', work: 'requests_recorded' };
    default:
      return null;
  }
}
