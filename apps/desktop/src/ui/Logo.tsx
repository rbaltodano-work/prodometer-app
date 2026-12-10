// The app's mark: a gauge with its needle. It is drawn in currentColor, so it follows the
// text colour of wherever it is placed and changes with the theme. The same shapes, in
// fixed colours, are in docs/brand/ and public/favicon.svg.

import { LOGO_FADED, LOGO_SOLID } from './logoShapes';

export function Logo({ className, title }: { className?: string; title?: string }) {
  return (
    <svg className={className} viewBox="0 0 356 394" fill="currentColor" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      {LOGO_SOLID.map((d) => (
        <path key={d} d={d} />
      ))}
      <g fillOpacity={0.5}>
        {LOGO_FADED.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
