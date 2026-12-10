// These cases mirror the unit tests in crates/prodometer-core/src/domain, with the same
// inputs and expected values, so the shared rules are exercised even where the Rust
// tests cannot be run.

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STALE_AFTER_MILLIS,
  assessAttention,
  checkPeriod,
  classifyEvent,
  compareAttention,
  computeProgress,
  dateFromDays,
  daysSinceEpoch,
  daysUntil,
  deriveSessionState,
  findOverlaps,
  isActiveState,
  isValidRank,
  normalizeScope,
  parseDate,
  plusMonths,
  rankBetween,
  reasonWeight,
  summarizeValue,
  totalOver,
} from './rules';
import type { Cadence, ValueCategory, ValueEntry } from '../../domain/types';

describe('dates', () => {
  it('parses only strict ISO dates', () => {
    expect(parseDate('2026-12-09')).toEqual({ year: 2026, month: 12, day: 9 });
    for (const bad of ['2026-2-31', '2026-02-30', '2026-13-01', '2026/12/09', '20261209', '', '2026-12-09T00:00', 'abcd-ef-gh', '0000-01-01']) {
      expect(parseDate(bad), bad).toBeNull();
    }
    expect(parseDate('2028-02-29')).not.toBeNull();
    expect(parseDate('2027-02-29')).toBeNull();
  });

  it('round-trips epoch days', () => {
    expect(daysSinceEpoch('1970-01-01')).toBe(0);
    expect(daysSinceEpoch('1970-01-02')).toBe(1);
    expect(daysSinceEpoch('1969-12-31')).toBe(-1);
    expect(daysSinceEpoch('2000-03-01')).toBe(11_017);
    for (const text of ['1999-12-31', '2000-02-29', '2026-12-09', '2100-03-01']) {
      expect(dateFromDays(daysSinceEpoch(text))).toBe(text);
    }
  });

  it('counts days between dates', () => {
    expect(daysUntil('2026-12-09', '2026-12-16')).toBe(7);
    expect(daysUntil('2026-12-09', '2026-12-01')).toBe(-8);
  });

  it('adds months with day clamping', () => {
    expect(plusMonths('2026-01-15', 0)).toBe('2026-01-15');
    expect(plusMonths('2026-01-15', 11)).toBe('2026-12-15');
    expect(plusMonths('2026-01-15', 12)).toBe('2027-01-15');
    expect(plusMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(plusMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(plusMonths('2028-02-29', 12)).toBe('2029-02-28');
  });
});

describe('ordering keys', () => {
  const mid = (before: string | null, after: string | null) => {
    const key = rankBetween(before, after);
    expect(isValidRank(key), key).toBe(true);
    if (before !== null) expect(before < key, `${before} < ${key}`).toBe(true);
    if (after !== null) expect(key < after, `${key} < ${after}`).toBe(true);
    return key;
  };

  it('starts in the middle', () => {
    expect(mid(null, null)).toBe('V');
  });

  it('fits between any neighbours', () => {
    const pairs: Array<[string | null, string | null]> = [
      ['V', null], [null, 'V'], ['A', 'B'], ['A', 'A1'], ['A', 'A01'], ['Az', 'B'],
      ['zz', null], [null, '1'], [null, '01'], ['A1', 'A2'], ['A', 'B1'],
    ];
    for (const [before, after] of pairs) mid(before, after);
  });

  it('stays ordered under repeated insertion at either end', () => {
    let last = mid(null, null);
    for (let i = 0; i < 200; i++) last = mid(last, null);
    let first = mid(null, null);
    for (let i = 0; i < 200; i++) first = mid(null, first);
  });

  it('stays ordered under repeated insertion into the same gap', () => {
    const lo = mid(null, null);
    let hi = mid(lo, null);
    for (let i = 0; i < 200; i++) hi = mid(lo, hi);
    const hiFixed = mid(lo, null);
    let low = lo;
    for (let i = 0; i < 200; i++) low = mid(low, hiFixed);
  });

  it('keeps a random sequence of insertions sorted', () => {
    // Deterministic pseudo-random positions, so a failure is reproducible.
    let seed = 42;
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    const keys: string[] = [];
    for (let i = 0; i < 500; i++) {
      const at = next(keys.length + 1);
      keys.splice(at, 0, rankBetween(keys[at - 1] ?? null, keys[at] ?? null));
    }
    expect([...keys].sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('rejects invalid neighbours', () => {
    expect(() => rankBetween('B', 'A')).toThrow();
    expect(() => rankBetween('A', 'A')).toThrow();
    expect(() => rankBetween('A0', null)).toThrow();
    expect(() => rankBetween('', null)).toThrow();
    expect(() => rankBetween(null, 'a-b')).toThrow();
  });
});

describe('attention', () => {
  const today = '2026-12-09';
  const input = (status: 'todo' | 'in_review' | 'done', priority: 'low' | 'medium' | 'high' | 'urgent', dueDate: string | null, isBlocked: boolean) => ({
    status, priority, dueDate, isBlocked,
  });

  it('ignores quiet and finished tasks', () => {
    expect(assessAttention(input('todo', 'medium', null, false), today)).toBeNull();
    expect(assessAttention(input('todo', 'low', '2027-06-01', false), today)).toBeNull();
    expect(assessAttention(input('done', 'urgent', '2026-01-01', true), today)).toBeNull();
  });

  it('lists reasons heaviest first and sums them', () => {
    const a = assessAttention(input('in_review', 'high', '2026-12-05', true), today)!;
    expect(a.reasons).toEqual([{ kind: 'awaiting_review' }, { kind: 'blocked' }, { kind: 'overdue', days: 4 }, { kind: 'high_priority' }]);
    expect(a.score).toBe(50 + 45 + 44 + 15);
  });

  it('classifies due dates by distance', () => {
    const reason = (due: string) => assessAttention(input('todo', 'low', due, false), today)?.reasons[0] ?? null;
    expect(reason('2026-12-09')).toEqual({ kind: 'due_soon', days: 0 });
    expect(reason('2026-12-16')).toEqual({ kind: 'due_soon', days: 7 });
    expect(reason('2026-12-17')).toBeNull();
    expect(reason('2026-12-08')).toEqual({ kind: 'overdue', days: 1 });
  });

  it('bounds the weights', () => {
    expect(reasonWeight({ kind: 'overdue', days: 400 })).toBe(60);
    expect(reasonWeight({ kind: 'due_soon', days: 0 })).toBe(25);
    expect(reasonWeight({ kind: 'due_soon', days: 7 })).toBe(11);
  });

  it('orders by score, then due date, then priority', () => {
    const review = { score: 50, dueDate: null, priority: 'low' as const };
    const urgent = { score: 35, dueDate: null, priority: 'urgent' as const };
    const urgentDated = { score: 35, dueDate: '2027-03-01', priority: 'urgent' as const };
    expect(compareAttention(review, urgent)).toBeLessThan(0);
    expect(compareAttention(urgentDated, urgent)).toBeLessThan(0);
  });
});

describe('progress', () => {
  const base = { manualPercent: null, milestones: [], tasksTotal: 0, tasksDone: 0 };

  it('reports manual progress as entered', () => {
    expect(computeProgress('manual', { ...base, manualPercent: 40, tasksTotal: 10, tasksDone: 9 })).toEqual({
      percent: 40, method: 'manual', basis: 'Entered manually',
    });
    expect(computeProgress('manual', base).percent).toBeNull();
  });

  it('respects milestone weights', () => {
    const weighted = computeProgress('milestones', { ...base, milestones: [{ weight: 1, completed: true }, { weight: 3, completed: false }] });
    expect(weighted.percent).toBe(25);
    expect(weighted.basis).toBe('1 of 2 milestones complete, weighted');
    const even = computeProgress('milestones', {
      ...base,
      milestones: [{ weight: 1, completed: true }, { weight: 1, completed: true }, { weight: 1, completed: false }],
    });
    expect(even.percent).toBe(66);
    expect(even.basis).toBe('2 of 3 milestones complete');
    expect(computeProgress('milestones', base).percent).toBeNull();
  });

  it('says what task progress is not', () => {
    const p = computeProgress('tasks', { ...base, tasksTotal: 8, tasksDone: 2 });
    expect(p.percent).toBe(25);
    expect(p.basis).toContain('not an estimate of total project completion');
  });

  it('never rounds nearly done up to complete', () => {
    expect(computeProgress('tasks', { ...base, tasksTotal: 200, tasksDone: 199 }).percent).toBe(99);
    expect(computeProgress('tasks', { ...base, tasksTotal: 200, tasksDone: 200 }).percent).toBe(100);
  });
});

describe('business value', () => {
  const year2027 = { start: '2027-01-01', end: '2027-12-31' };
  const entry = (category: ValueCategory, certainty: 'projected' | 'verified', amount: number | null, cadence: Cadence): ValueEntry => ({
    id: 'v', projectId: 'p', category, certainty, label: 'x', amountMinor: amount, currency: 'USD', hoursHundredths: null,
    cadence, escalationBps: 0, periodStart: null, periodEnd: null, assumptions: '', source: '', evidence: '', createdAt: 0, updatedAt: 0,
  });

  it('counts one-time amounts once when dated inside the horizon', () => {
    const total = (start: string | null) => totalOver(50_000, 'one_time', 0, start, null, year2027);
    expect(total(null)).toBe(50_000);
    expect(total('2027-06-30')).toBe(50_000);
    expect(total('2026-12-31')).toBe(0);
    expect(total('2028-01-01')).toBe(0);
  });

  it('accrues monthly amounts per whole month', () => {
    expect(totalOver(1_000, 'monthly', 0, null, null, year2027)).toBe(12_000);
    expect(totalOver(1_000, 'monthly', 0, '2027-07-01', null, year2027)).toBe(6_000);
    expect(totalOver(1_000, 'monthly', 0, '2027-07-15', null, year2027)).toBe(5_000);
    expect(totalOver(1_000, 'monthly', 0, null, '2027-03-31', year2027)).toBe(3_000);
    expect(totalOver(1_000, 'monthly', 0, '2028-01-01', null, year2027)).toBe(0);
    expect(totalOver(1_000, 'monthly', 0, null, '2026-06-30', year2027)).toBe(0);
  });

  it('prorates annual amounts by whole months', () => {
    expect(totalOver(120_000, 'annual', 0, null, null, year2027)).toBe(120_000);
    expect(totalOver(120_000, 'annual', 0, '2027-10-01', null, year2027)).toBe(30_000);
    expect(totalOver(10_000, 'annual', 0, null, '2027-05-31', year2027)).toBe(4_167);
  });

  it('compounds escalation yearly from the entry start', () => {
    expect(totalOver(10_000_000, 'annual', 300, null, null, { start: '2027-01-01', end: '2029-12-31' })).toBe(30_909_000);
    expect(totalOver(10_000_000, 'annual', 300, '2026-01-01', null, year2027)).toBe(10_300_000);
    expect(totalOver(100_000, 'monthly', 1_000, null, null, { start: '2027-01-01', end: '2028-12-31' })).toBe(2_520_000);
  });

  it('yields nothing for a reversed horizon', () => {
    expect(totalOver(1_000, 'monthly', 0, null, null, { start: '2027-12-31', end: '2027-01-01' })).toBe(0);
  });

  it('keeps projected and verified figures apart', () => {
    const usd = summarizeValue(
      [
        entry('cost_avoidance', 'projected', 9_000_000, 'one_time'),
        entry('savings', 'verified', 1_200_000, 'one_time'),
        entry('implementation_cost', 'projected', 2_000_000, 'one_time'),
        entry('actual_internal_expense', 'verified', 500_000, 'one_time'),
      ],
      year2027,
    ).byCurrency.USD!;
    expect(usd.projectedBenefit).toBe(9_000_000);
    expect(usd.verifiedBenefit).toBe(1_200_000);
    expect(usd.costs).toEqual({ projected: 2_000_000, verified: 500_000 });
  });

  it('treats a vendor quote as a reference, not a saving', () => {
    const usd = summarizeValue(
      [entry('vendor_quote', 'projected', 25_000_000, 'one_time'), entry('recurring_vendor_cost', 'projected', 100_000, 'monthly')],
      year2027,
    ).byCurrency.USD!;
    expect(usd.vendorReference).toBe(25_000_000 + 1_200_000);
    expect(usd.projectedBenefit).toBe(0);
    expect(usd.verifiedBenefit).toBe(0);
  });

  it('never combines currencies', () => {
    const cad = { ...entry('savings', 'verified', 300, 'one_time'), currency: 'CAD' };
    const summary = summarizeValue([entry('savings', 'verified', 100, 'one_time'), cad], year2027);
    expect(summary.byCurrency.USD!.savings.verified).toBe(100);
    expect(summary.byCurrency.CAD!.savings.verified).toBe(300);
  });

  it('counts hours and qualitative entries apart from money', () => {
    const hours = { ...entry('hours_saved', 'projected', null, 'monthly'), hoursHundredths: 1_250 };
    const improvement = entry('operational_improvement', 'projected', null, 'one_time');
    const summary = summarizeValue([hours, improvement], year2027);
    expect(summary.hoursSavedHundredths).toEqual({ projected: 15_000, verified: 0 });
    expect(summary.operationalImprovements).toBe(1);
    expect(summary.byCurrency).toEqual({});
  });

  it('does not overflow on extreme amounts', () => {
    const total = totalOver(Number.MAX_SAFE_INTEGER, 'monthly', 100_000, null, null, { start: '2000-01-01', end: '2199-12-31' });
    expect(total).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('agent sessions', () => {
  const T0 = 1_800_000_000_000;
  const LIMIT = DEFAULT_STALE_AFTER_MILLIS;

  it('shows a recent report as reported', () => {
    for (const reported of ['idle', 'working', 'blocked', 'awaiting_review', 'completed'] as const) {
      expect(deriveSessionState(reported, T0, null, T0 + LIMIT)).toBe(reported);
    }
  });

  it('shows a quiet working session as stale, not working', () => {
    for (const reported of ['idle', 'working', 'blocked'] as const) {
      const state = deriveSessionState(reported, T0, null, T0 + LIMIT + 1);
      expect(state).toBe('stale');
      expect(isActiveState(state)).toBe(false);
    }
  });

  it('does not mark handed-over work stale', () => {
    expect(deriveSessionState('awaiting_review', T0, null, T0 + LIMIT * 100)).toBe('awaiting_review');
    expect(deriveSessionState('completed', T0, null, T0 + LIMIT * 100)).toBe('completed');
  });

  it('shows an ended session as ended', () => {
    expect(deriveSessionState('working', T0, T0 + 1, T0 + 2)).toBe('ended');
  });
});

describe('scope overlap', () => {
  const scope = (sessionId: string, repositoryId: string | null, path: string) => ({ sessionId, repositoryId, segments: normalizeScope(path) });

  it('normalizes common spellings', () => {
    for (const spelling of ['src/map', 'src/map/', './src/map', 'src\\map\\', 'src/map/**', 'src/map/*', ' src//map ']) {
      expect(normalizeScope(spelling), spelling).toEqual(['src', 'map']);
    }
    expect(normalizeScope('**')).toEqual([]);
  });

  it('rejects paths outside the repository', () => {
    for (const bad of ['', '   ', '/etc/passwd', 'C:\\Windows', 'c:/x', '../other', 'src/../../x', '\\\\server\\share']) {
      expect(() => normalizeScope(bad), bad).toThrow();
    }
  });

  it('finds nested paths and ignores siblings', () => {
    const found = findOverlaps([
      scope('s1', 'r1', 'src/map'),
      scope('s2', 'r1', 'src/map/layers/parcels.ts'),
      scope('s3', 'r1', 'src/settings'),
    ]);
    expect(found).toEqual([{ firstSessionId: 's1', secondSessionId: 's2', path: 'src/map/layers/parcels.ts', certainty: 'declared' }]);
    expect(findOverlaps([scope('s1', 'r1', 'src/map'), scope('s2', 'r1', 'src/mapping')])).toEqual([]);
  });

  it('treats different repositories as separate and unknown ones as possible', () => {
    expect(findOverlaps([scope('s1', 'r1', 'src'), scope('s2', 'r2', 'src')])).toEqual([]);
    const unknown = findOverlaps([scope('s1', 'r1', 'src'), scope('s2', null, 'src/api')]);
    expect(unknown).toHaveLength(1);
    expect(unknown[0]!.certainty).toBe('possible');
  });
});

// The same cases as crates/prodometer-core/src/domain/report.rs.
describe('progress reports', () => {
  const NOW = 1_765_000_000_000;

  it('keeps the dates and stops the span at now', () => {
    expect(checkPeriod('2025-12-01', '2025-12-31', NOW - 1_000, NOW + 50_000, NOW)).toEqual({ start: '2025-12-01', end: '2025-12-31', from: NOW - 1_000, to: NOW });
    expect(checkPeriod('2025-11-01', '2025-11-01', 10, 20, NOW)).toMatchObject({ to: 20 });
  });

  it('refuses bad periods with the field to fix', () => {
    const field = (r: ReturnType<typeof checkPeriod>) => ('field' in r ? r.field : null);
    expect(field(checkPeriod('', '2025-12-01', 0, 1, NOW))).toBe('start');
    expect(field(checkPeriod('2025-12-01', '2025-13-01', 0, 1, NOW))).toBe('end');
    expect(field(checkPeriod('2025-12-02', '2025-12-01', 0, 1, NOW))).toBe('end');
    expect(field(checkPeriod('2025-12-01', '2025-12-01', 5, 4, NOW))).toBe('end');
    expect(field(checkPeriod('2025-12-01', '2025-12-01', NOW + 1, NOW + 2, NOW))).toBe('start');
  });

  it('classifies entries by type', () => {
    expect(classifyEvent('task.completed')).toEqual({ kind: 'task_completed' });
    expect(classifyEvent('task.approved')).toEqual({ kind: 'task_completed' });
    expect(classifyEvent('milestone.completed')).toEqual({ kind: 'milestone_completed' });
    expect(classifyEvent('context.document_saved')).toEqual({ kind: 'other', work: 'context_edited' });
    expect(classifyEvent('communication.recorded')).toEqual({ kind: 'other', work: 'requests_recorded' });
    expect(classifyEvent('task.status_changed')).toBeNull();
    expect(classifyEvent('milestone.reopened')).toBeNull();
    expect(classifyEvent('task.changes_requested')).toBeNull();
  });
});
