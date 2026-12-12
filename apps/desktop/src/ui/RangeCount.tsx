// The range picker's footer counter: how long the range is, and how many business days that
// is. Each number rolls (ui/Ticker.tsx) as the range grows or shrinks under the pointer, and
// the words agree with them. Two spans, one at each end of the footer; the text reads the
// same as dayCount.ts's labels ("1 Week & 3 Days", "or 6 Business Days").

import { businessDayWord, businessDays, dayWord, rangeParts, weekWord } from './dayCount';
import { Ticker } from './Ticker';

export function RangeCount({ first, last }: { first: number; last: number }) {
  const { weeks, days } = rangeParts(first, last);
  const business = businessDays(first, last);
  return (
    <>
      <span>
        {/* Each part keeps its place in the tree, so a number that stays rolls rather than
            starting again when the other part appears or goes. */}
        {weeks > 0 ? (
          <>
            <Ticker value={weeks} /> {weekWord(weeks)}
          </>
        ) : null}
        {weeks > 0 && days > 0 ? ' & ' : null}
        {days > 0 ? (
          <>
            <Ticker value={days} /> {dayWord(days)}
          </>
        ) : null}
      </span>
      <span className="date-range-business">
        or <Ticker value={business} /> {businessDayWord(business)}
      </span>
    </>
  );
}
