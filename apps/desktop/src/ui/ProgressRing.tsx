// A progress figure drawn as a ring, with what it counts in the middle (the children).
//
// Given two to MAX_SEGMENTS parts (a project's milestones), the ring is cut into one arc per
// part, in the order given, each as long as its share of the whole (its weight) and filled
// when that part is done. With more parts than that, or when a part would be too thin to see
// as its own arc, it is drawn whole and filled to `percent`, which reads more precisely than a
// row of slivers. Without parts it is always drawn whole.
//
// Arcs have round ends. Each arc is shortened by its round ends, so what is seen matches the
// share it stands for: a whole ring at 30% shows exactly 30% of the way round.

import type { CSSProperties, ReactNode } from 'react';

export const MAX_SEGMENTS = 6;

const SIZE = 128;
const STROKE = 14;
const RADIUS = (SIZE - STROKE) / 2;
const CENTER = SIZE / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** How far, in degrees, a round end reaches past the end of its arc. */
const CAP = (STROKE / 2 / RADIUS) * (180 / Math.PI);
/** The space seen between two arcs, in degrees: about 6px at this size. */
const GAP = 6;
/** An arc shorter than this, in degrees and not counting its ends, is too thin to read as a part. */
const MIN_ARC = 4;
/** Longer than the ring, so a dash pattern never repeats. */
const DASH_GAP = 1000;

export interface RingSegment {
  filled: boolean;
  weight: number;
}

/** In degrees clockwise from twelve o'clock, round ends not included. */
export interface RingArc {
  start: number;
  length: number;
  filled: boolean;
}

/** The arcs for `segments`, or null when they should be drawn as a whole ring instead. */
export function segmentArcs(segments: readonly RingSegment[]): RingArc[] | null {
  if (segments.length < 2 || segments.length > MAX_SEGMENTS) return null;
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.weight), 0);
  if (total <= 0) return null;
  const arcs: RingArc[] = [];
  let at = 0;
  for (const segment of segments) {
    const share = (360 * Math.max(0, segment.weight)) / total;
    const length = share - GAP - 2 * CAP;
    if (length < MIN_ARC) return null;
    arcs.push({ start: at + GAP / 2 + CAP, length, filled: segment.filled });
    at += share;
  }
  return arcs;
}

/** The filled arc of a whole ring at `percent`, or null when nothing is filled. */
export function wholeArc(percent: number | null): RingArc | null {
  if (percent === null || percent <= 0) return null;
  const sweep = (Math.min(percent, 100) / 100) * 360;
  return { start: CAP, length: Math.max(0, sweep - 2 * CAP), filled: true };
}

const px = (degrees: number) => (degrees / 360) * CIRCUMFERENCE;

function Arc({ arc, className, index = 0 }: { arc: RingArc; className: string; index?: number }) {
  // A dash a hair long, not zero, so an arc fills from a dot as it draws in.
  const style = {
    strokeDasharray: `${arc.filled ? Math.max(px(arc.length), 0.001) : 0.001} ${DASH_GAP}`,
    '--ring-delay': `${index * 70}ms`,
  } as CSSProperties;
  return (
    <circle
      className={className}
      cx={CENTER}
      cy={CENTER}
      r={RADIUS}
      strokeWidth={STROKE}
      transform={`rotate(${arc.start - 90} ${CENTER} ${CENTER})`}
      data-filled={arc.filled ? 'true' : 'false'}
      style={style}
    />
  );
}

export function ProgressRing({ percent, segments, label, color, title, children }: {
  /** Used when the ring is drawn whole. */
  percent: number | null;
  segments?: readonly RingSegment[];
  /** What the ring says, read out in place of the drawing. */
  label: string;
  /** The colour of the filled arcs, as a CSS colour; a neutral grey when left out. */
  color?: string;
  title?: string;
  children?: ReactNode;
}) {
  const arcs = segments ? segmentArcs(segments) : null;
  const whole = arcs ? null : wholeArc(percent);
  const style = color ? ({ '--ring-fill': color } as CSSProperties) : undefined;

  return (
    <div className="progress-ring" role="img" aria-label={label} title={title} data-shape={arcs ? 'segments' : 'whole'} style={style}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" focusable="false">
        {arcs ? (
          arcs.map((arc, i) => (
            <g key={i}>
              <Arc arc={{ ...arc, filled: true }} className="progress-ring-track" />
              <Arc arc={arc} className="progress-ring-fill" index={i} />
            </g>
          ))
        ) : (
          <>
            <circle className="progress-ring-track" cx={CENTER} cy={CENTER} r={RADIUS} strokeWidth={STROKE} />
            <Arc arc={whole ?? { start: CAP, length: 0, filled: false }} className="progress-ring-fill" />
          </>
        )}
      </svg>
      <div className="progress-ring-center" aria-hidden="true">
        {children}
      </div>
    </div>
  );
}
