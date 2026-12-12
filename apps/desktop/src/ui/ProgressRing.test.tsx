import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_SEGMENTS, ProgressRing, segmentArcs, wholeArc } from './ProgressRing';

const even = (count: number, filled: number) => Array.from({ length: count }, (_, i) => ({ filled: i < filled, weight: 1 }));

describe('segmentArcs', () => {
  it('cuts the ring into one arc per part, in order, spaced evenly', () => {
    const arcs = segmentArcs(even(5, 2));
    expect(arcs).toHaveLength(5);
    expect(arcs?.map((a) => a.filled)).toEqual([true, true, false, false, false]);
    const lengths = new Set(arcs?.map((a) => a.length.toFixed(6)));
    expect(lengths.size).toBe(1);
    const starts = arcs?.map((a) => a.start) ?? [];
    for (let i = 1; i < starts.length; i += 1) expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeCloseTo(72);
  });

  it('fills the parts that are done, wherever they are', () => {
    expect(segmentArcs([{ filled: false, weight: 1 }, { filled: true, weight: 1 }, { filled: false, weight: 1 }])?.map((a) => a.filled)).toEqual([false, true, false]);
  });

  it('makes each arc as long as its weight', () => {
    const arcs = segmentArcs([{ filled: true, weight: 1 }, { filled: false, weight: 3 }]) ?? [];
    // Shares of 90° and 270°; the space and the round ends take the same from each.
    expect((arcs[1]?.length ?? 0) - (arcs[0]?.length ?? 0)).toBeCloseTo(180);
  });

  it('draws the ring whole beyond six parts, for one part, or when a part would be a sliver', () => {
    expect(segmentArcs(even(MAX_SEGMENTS, 0))).toHaveLength(MAX_SEGMENTS);
    expect(segmentArcs(even(MAX_SEGMENTS + 1, 0))).toBeNull();
    expect(segmentArcs(even(1, 1))).toBeNull();
    expect(segmentArcs([{ filled: true, weight: 1 }, { filled: false, weight: 100 }])).toBeNull();
  });
});

describe('wholeArc', () => {
  it('fills nothing at no figure or zero, and never past the whole ring', () => {
    expect(wholeArc(null)).toBeNull();
    expect(wholeArc(0)).toBeNull();
    const full = wholeArc(100);
    const over = wholeArc(140);
    expect(over).toEqual(full);
    // The round ends make up the rest of the circle.
    expect((full?.length ?? 0) + 2 * (full?.start ?? 0)).toBeCloseTo(360);
  });
});

describe('ProgressRing', () => {
  afterEach(cleanup);

  it('reads out its label, not the drawing', () => {
    render(
      <ProgressRing percent={40} segments={even(5, 2)} label="40%: 2 of 5 milestones complete">
        2
      </ProgressRing>,
    );
    const ring = screen.getByRole('img', { name: '40%: 2 of 5 milestones complete' });
    expect(ring.dataset.shape).toBe('segments');
    expect(ring.querySelectorAll('.progress-ring-fill[data-filled="true"]')).toHaveLength(2);
    expect(ring.querySelectorAll('.progress-ring-fill[data-filled="false"]')).toHaveLength(3);
  });

  it('is drawn whole without parts, and takes the colour it is given', () => {
    const { container } = render(<ProgressRing percent={45} label="45%" color="var(--project-color-blue)" />);
    const ring = container.querySelector<HTMLElement>('.progress-ring');
    expect(ring?.dataset.shape).toBe('whole');
    expect(ring?.style.getPropertyValue('--ring-fill')).toBe('var(--project-color-blue)');
    expect(ring?.querySelectorAll('.progress-ring-fill[data-filled="true"]')).toHaveLength(1);
  });
});
