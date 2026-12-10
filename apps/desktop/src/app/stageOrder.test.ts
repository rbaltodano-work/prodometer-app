import { beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_STATUSES } from '../domain/types';
import { arrangeStages, forgetStageOrders, placeShown, readStageOrder, saveStageOrder } from './stageOrder';

beforeEach(() => {
  window.localStorage.clear();
  forgetStageOrders();
});

describe('arrangeStages', () => {
  it('starts as active, on hold, maintenance, planning, archived, completed', () => {
    expect(arrangeStages([])).toEqual(['active', 'on_hold', 'maintenance', 'planning', 'archived', 'completed']);
    expect(arrangeStages(undefined)).toEqual([...PROJECT_STATUSES]);
  });

  it('puts the named stages first and the rest after, in the usual order', () => {
    expect(arrangeStages(['planning', 'completed'])).toEqual(['planning', 'completed', 'active', 'on_hold', 'maintenance', 'archived']);
  });

  it('ignores names that are not stages and repeats', () => {
    expect(arrangeStages(['planning', 'nonsense', 'planning', 7, 'active'])).toEqual(['planning', 'active', 'on_hold', 'maintenance', 'archived', 'completed']);
  });
});

describe('placeShown', () => {
  const full = arrangeStages([]); // active, on hold, maintenance, planning, archived, completed

  it('puts the moved stage right before the stage it now sits above', () => {
    // Only active, planning and completed have projects; planning is dragged above active.
    expect(placeShown(full, ['planning', 'active', 'completed'], 'planning')).toEqual(['planning', 'active', 'on_hold', 'maintenance', 'archived', 'completed']);
  });

  it('puts the moved stage right after the stage above it when it goes last', () => {
    expect(placeShown(full, ['planning', 'completed', 'active'], 'active')).toEqual(['on_hold', 'maintenance', 'planning', 'archived', 'completed', 'active']);
  });

  it('keeps the stages that are not shown in their order, and puts the shown ones in the order given', () => {
    const next = placeShown(full, ['completed', 'active', 'planning'], 'completed');
    expect(next.filter((name) => ['completed', 'active', 'planning'].includes(name))).toEqual(['completed', 'active', 'planning']);
    expect(next.filter((name) => ['on_hold', 'maintenance', 'archived'].includes(name))).toEqual(['on_hold', 'maintenance', 'archived']);
  });

  it('changes nothing for a stage that is not shown', () => {
    expect(placeShown(full, ['active'], 'planning')).toEqual(full);
  });
});

describe('saved stage order', () => {
  it('is kept per workspace and read back', () => {
    saveStageOrder('w1', ['planning', ...PROJECT_STATUSES.filter((s) => s !== 'planning')]);
    forgetStageOrders();
    expect(readStageOrder('w1')[0]).toBe('planning');
    expect(readStageOrder('w2')).toEqual([...PROJECT_STATUSES]);
  });

  it('stores nothing when the order is the usual one', () => {
    saveStageOrder('w1', ['planning', ...PROJECT_STATUSES.filter((s) => s !== 'planning')]);
    saveStageOrder('w1', PROJECT_STATUSES);
    expect(window.localStorage.getItem('prodometer.stages.v1.w1')).toBeNull();
  });

  it('reads the usual order from storage that is not an order', () => {
    window.localStorage.setItem('prodometer.stages.v1.w1', '{"oops":true}');
    expect(readStageOrder('w1')).toEqual([...PROJECT_STATUSES]);
  });
});
