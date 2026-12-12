// The folder icon for projects, from the Project Kepler design file (node 112:179). It is an
// inline SVG with a coloured illustration rather than a Lucide outline, so it ignores stroke
// settings; it takes the same props as a Lucide icon so it can stand wherever one does.
//
// Built to be animated and recoloured from CSS (styles/base.css, "Folder icon"):
// - Three named parts, back to front: `.folder-back`, `.folder-sheet`, `.folder-front`.
//   Each is its own group, so it can be transformed on its own; each part's hinge
//   (transform-origin) is its bottom edge, so tilting `.folder-front` opens the folder.
//   Transforms go on these outer groups; the inner shadows sit on inner groups so they
//   move with their part. The sheet is clipped to the closed folder's outline.
// - Colours come from `--folder-color` (back and front), `--folder-front-color` (front
//   only, defaults to `--folder-color`) and `--folder-sheet-color`. The `color` prop sets
//   `--folder-color` for one icon. The glow under the icon follows `--folder-color`.

import { forwardRef, useId, type CSSProperties } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';

const BACK_PANEL =
  'M42 53C42 23.7289 65.7289 0 95 0H172.759C191.009 0 207.716 10.2387 216 26.5C224.284 42.7613 240.991 53 259.241 53H446C485.765 53 518 85.2355 518 125V259C518 298.764 485.765 331 446 331H114C74.2355 331 42 298.764 42 259L42 53Z';
const FRONT_PANEL =
  'M9.66358 222.574C4.52359 179.717 37.9875 142 81.1513 142H479.849C523.013 142 556.476 179.717 551.336 222.574L528.909 409.574C524.568 445.763 493.869 473 457.421 473H103.579C67.1308 473 36.4316 445.763 32.0913 409.574L9.66358 222.574Z';

const FolderSvg = forwardRef<SVGSVGElement, LucideProps>(function FolderIcon(
  { size, className, color, style, strokeWidth: _strokeWidth, absoluteStrokeWidth: _absolute, ...rest },
  ref,
) {
  // Filter ids must be unique on the page, and useId's output is not a safe url() fragment.
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const back = `folder-back-${id}`;
  const front = `folder-front-${id}`;
  const sheet = `folder-sheet-${id}`;
  const colourStyle = color ? ({ '--folder-color': color } as CSSProperties) : undefined;
  return (
    <svg
      ref={ref}
      viewBox="0 0 561 473"
      width={size}
      height={size}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={['folder-icon', className].filter(Boolean).join(' ')}
      style={colourStyle || style ? { ...colourStyle, ...style } : undefined}
      {...rest}
    >
      <g className="folder-back">
        <g filter={`url(#${back})`}>
          <path d={BACK_PANEL} />
        </g>
      </g>
      <g clipPath={`url(#${sheet})`}>
        <g className="folder-sheet">
          <rect x="75" y="83" width="410" height="390" rx="42" />
        </g>
      </g>
      <g className="folder-front">
        <g filter={`url(#${front})`}>
          <path d={FRONT_PANEL} />
        </g>
      </g>
      <defs>
        <InnerShadow id={back} x="42" y="0" width="476" height="343" />
        <InnerShadow id={front} x="9.14142" y="142" width="542.717" height="343" />
        {/* The closed folder's outline. It sits on a group outside the sheet, so it stays put
            while the sheet moves: a sheet sliding or turning never shows past the folder. */}
        <clipPath id={sheet}>
          <path d={BACK_PANEL} />
          <path d={FRONT_PANEL} />
        </clipPath>
      </defs>
    </svg>
  );
});

/** A white inner shadow 12 units down with a 24-unit blur, as in the design file. */
function InnerShadow({ id, x, y, width, height }: { id: string; x: string; y: string; width: string; height: string }) {
  return (
    <filter id={id} x={x} y={y} width={width} height={height} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
      <feFlood floodOpacity="0" result="BackgroundImageFix" />
      <feBlend mode="normal" in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
      <feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha" />
      <feOffset dy="12" />
      <feGaussianBlur stdDeviation="24" />
      <feComposite in2="hardAlpha" operator="arithmetic" k2="-1" k3="1" />
      <feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0.5 0" />
      <feBlend mode="normal" in2="shape" result="effect1_innerShadow" />
    </filter>
  );
}

export const FolderIcon: LucideIcon = FolderSvg as LucideIcon;
