// A date field with its own calendar, in the company design system's pattern ("Date and
// month pickers"), in place of the browser's date input, whose pop-up cannot be styled.
//
// The field looks like a dropdown (Select.tsx): the date in words ("December 1, 2026") with
// a calendar icon at its right, or a dim placeholder. Picking a different day glides the
// filled square from the old day to the new one while the calendar closes.
//
// The calendar is a menu card under the field, right edges lined up, above it when there
// is more room there: the month between two steps, a row of weekdays, then six weeks. The chosen day is filled, today has a dot, days
// of the months either side are faint but can be pointed at and picked without the page
// turning (a range fills on into them), days outside `min`–`max` are faded.
// Keyboard: arrows move a day or a week, Page Up and Page Down a month, Home and End go to
// the week's ends, Enter or Space picks, Delete clears, Esc and Tab close. The value stays
// an ISO date.

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { projectColorVar } from "./FolderColorPicker";
import { useProjectColor } from "./ProjectColor";
import { RangeCount } from "./RangeCount";

const YEARS_PER_PAGE = 12;

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const GAP = 4;
const MARGIN = 8;
/** How long the chosen-day square glides (--duration-normal); the calendar closes over the same time. */
const GLIDE_MS = 380;

const reducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Days as whole numbers (days since 1970, in UTC so no clock change shifts them).
const DAY = 864e5;
const toDay = (iso: string) =>
  Math.floor(
    Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY,
  );
const toIso = (d: number) => new Date(d * DAY).toISOString().slice(0, 10);
const valid = (iso: string | undefined): iso is string =>
  !!iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) && toIso(toDay(iso)) === iso;
const todayDay = () => {
  const now = new Date();
  return Math.floor(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY,
  );
};
const parts = (d: number) => {
  const t = new Date(d * DAY);
  return {
    y: t.getUTCFullYear(),
    m: t.getUTCMonth(),
    date: t.getUTCDate(),
    weekday: t.getUTCDay(),
  };
};
const firstOfMonth = (y: number, m: number) =>
  Math.floor(Date.UTC(y, m, 1) / DAY);
const inWords = (d: number) =>
  new Date(d * DAY).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
const monthTitle = (y: number, m: number) =>
  new Date(Date.UTC(y, m, 1)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  });

/** Day `date` of a month (the month's last day when it has fewer). */
const inMonth = (y: number, m: number, date: number) =>
  Math.min(firstOfMonth(y, m) + date - 1, firstOfMonth(y, m + 1) - 1);

interface DatePickerProps {
  /** An ISO date, or "" for none. */
  value: string;
  /** An ISO date, or "" when cleared. */
  onChange: (iso: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  "aria-label"?: string;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
}

interface DateRange {
  /** ISO dates, or "" for none. */
  start: string;
  end: string;
}

export interface DateRangePickerProps
  extends Omit<DatePickerProps, "value" | "onChange"> {
  start: string;
  end: string;
  /**
   * Called once both days are chosen, earlier day first, or with two "" when cleared. With
   * `openEnded` it may also have one side "".
   */
  onChange: (range: DateRange) => void;
  /**
   * Lets the range have just a start or just an end: after the first click the calendar offers
   * "No end date" and "No start date", which keep that one day on its own.
   */
  openEnded?: boolean;
}

export function DatePicker(props: DatePickerProps) {
  return <Calendar {...props} />;
}

/**
 * One field for a span of days. The first click sets the start; moving toward the end fills
 * the days between week by week, left to right, and the second click sets the end.
 */
export function DateRangePicker({
  start,
  end,
  onChange,
  openEnded,
  placeholder = "Choose dates",
  ...rest
}: DateRangePickerProps) {
  return (
    <Calendar
      {...rest}
      placeholder={placeholder}
      value=""
      onChange={() => undefined}
      range={{ start, end, onChange, openEnded }}
    />
  );
}

/** How long the fill takes to cross one day. A week takes seven of these. */
const FILL_MS_PER_DAY = 24;
/** How long a band takes to pull back or to follow the pointer within a week. */
const FILL_SETTLE_MS = 90;

const shortDate = (d: number, year: boolean) =>
  new Date(d * DAY).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(year ? { year: "numeric" } : {}),
  });
const rangeInWords = (from: number, to: number) =>
  from === to
    ? inWords(from)
    : `${shortDate(from, parts(from).y !== parts(to).y)} – ${shortDate(to, true)}`;

/** One week's fill: `count` days from column `from`, and how its width should move. */
interface Band {
  key: string;
  from: number;
  count: number;
  /** The days it covered before this render. */
  before: number;
  ms: number;
  delay: number;
}

/** A week's band: set by custom properties, drawn and moved in app.css (`.date-band`). */
function BandView({ band, backwards }: { band: Band; backwards: boolean }) {
  return (
    <span
      className="date-band"
      aria-hidden="true"
      data-on={band.count > 0}
      data-moving={band.before > 0 && band.count > 0}
      data-dir={backwards ? "back" : undefined}
      style={
        {
          "--from": band.from,
          "--count": band.count,
          // Days to the right of the band, for the upward fill that grows from its right edge.
          "--end": 7 - band.from - band.count,
          "--ms": `${band.ms}ms`,
          "--delay": `${band.delay}ms`,
        } as CSSProperties
      }
    />
  );
}

function Calendar({
  value,
  onChange,
  min,
  max,
  placeholder = "Choose a date",
  className,
  style,
  disabled,
  range,
  "aria-label": ariaLabel,
}: DatePickerProps & {
  range?: DateRange & {
    onChange: (r: DateRange) => void;
    openEnded?: boolean;
  };
}) {
  // Inside a project the calendar takes on the project's folder colour.
  const projectColor = useProjectColor();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [host, setHost] = useState<Element | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLDivElement>(null);
  const yearsRef = useRef<HTMLDivElement>(null);
  /** Where the mark was last placed (day and shown month), so it only moves on a change. */
  const placed = useRef("");
  const id = useId();

  const selected = valid(value) ? toDay(value) : null;
  const rangeStart = range && valid(range.start) ? toDay(range.start) : null;
  const rangeEnd = range && valid(range.end) ? toDay(range.end) : null;
  const hasRange = rangeStart !== null || rangeEnd !== null;
  const first = valid(min) ? toDay(min) : null;
  const last = valid(max) ? toDay(max) : null;
  const today = todayDay();
  const off = (d: number) =>
    (first !== null && d < first) || (last !== null && d > last);
  const clamp = (d: number) => Math.min(last ?? d, Math.max(first ?? d, d));

  // The highlighted day (what Enter picks); the calendar shows its month.
  const [active, setActive] = useState(selected ?? today);
  // The month on show (its first day) while the pointer is on a day of the month either side,
  // so pointing there highlights that day without turning the page. null: `active`'s month.
  const [page, setPage] = useState<number | null>(null);
  // The day the calendar shows as chosen. It runs ahead of `value` while the mark glides.
  const [marked, setMarked] = useState<number | null>(selected);
  const [gliding, setGliding] = useState(false);
  // Range mode: the day the first click set, while the end is still to be chosen.
  const [anchor, setAnchor] = useState<number | null>(null);
  // Pressing the month's title swaps the days for a page of years; `yearFocus` is the highlighted one.
  const [view, setView] = useState<"days" | "years">("days");
  const [yearFocus, setYearFocus] = useState(0);
  const start = page ?? firstOfMonth(parts(active).y, parts(active).m);
  // The month on show.
  const a = parts(start);
  const gridStart = start - parts(start).weekday;
  const weeks = Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => gridStart + w * 7 + i),
  );
  const showing = open && !leaving;

  function show() {
    if (disabled) return;
    // Inside a modal <dialog> the calendar must live in the dialog, or it would sit under it.
    setHost(triggerRef.current?.closest("dialog") ?? document.body);
    setActive((range ? (rangeStart ?? rangeEnd) : selected) ?? clamp(today));
    setPage(null);
    setMarked(selected);
    setAnchor(null);
    setGliding(false);
    setView("days");
    setLeaving(false);
    setOpen(true);
  }

  const finish = useCallback(() => {
    setOpen(false);
    setLeaving(false);
  }, []);

  const close = useCallback(
    (refocus = true) => {
      const menu = menuRef.current;
      if (menu && typeof menu.getAnimations === "function") setLeaving(true);
      else finish();
      if (refocus) triggerRef.current?.focus({ preventScroll: true });
    },
    [finish],
  );

  function finishRange(from: number, to: number) {
    if (!range) return;
    setAnchor(null);
    close();
    range.onChange({
      start: toIso(Math.min(from, to)),
      end: toIso(Math.max(from, to)),
    });
  }

  /**
   * Picks up one end of the chosen range: the other end stays put as the start of the fill,
   * and the day moved to ends it, so taking the start past the end makes the old end the new
   * start. Returns false when `d` is not an end of the chosen range.
   */
  function grab(d: number) {
    if (!range || anchor !== null || !span || off(d)) return false;
    if (d !== span[0] && d !== span[1]) return false;
    setAnchor(d === span[0] ? span[1] : span[0]);
    setActive(d);
    return true;
  }
  // Pressing an end of the range and dragging it: where the press began, and whether the click
  // that follows the release belongs to that press (it must not also drop the end).
  const pressed = useRef<number | null>(null);
  const pressClick = useRef(false);

  function pick(d: number) {
    if (off(d) || gliding) return;
    if (range) {
      // The first pick sets the start (or picks up an end of the chosen range); the second
      // sets the end, whichever side of the first it falls.
      if (anchor === null) {
        if (!grab(d)) {
          setAnchor(d);
          setActive(d);
        }
        return;
      }
      finishRange(anchor, d);
      return;
    }
    if (d === selected) return close();
    onChange(toIso(d));
    const menu = menuRef.current;
    if (!menu || typeof menu.getAnimations !== "function" || reducedMotion())
      return close();
    // The square glides while the calendar settles out; both take GLIDE_MS (`.gliding` in app.css).
    setMarked(d);
    setGliding(true);
    close();
  }

  function clear() {
    if (range) range.onChange({ start: "", end: "" });
    else onChange("");
  }

  // Range mode: the days to fill. While a start is set it runs from there to the day the
  // pointer (or the keyboard) is on; otherwise it is the range that was chosen.
  const span: [number, number] | null = !range
    ? null
    : anchor !== null
      ? [Math.min(anchor, active), Math.max(anchor, active)]
      : hasRange
        ? [(rangeStart ?? rangeEnd) as number, (rangeEnd ?? rangeStart) as number]
        : null;
  // The fill grows away from the start: downwards, or upwards when the end comes first.
  const backwards = anchor !== null && active < anchor;

  // Put the mark over the chosen day. It glides only when a pick moves it within the shown
  // month; on opening or turning the month it is placed at once.
  useLayoutEffect(() => {
    const mark = markRef.current;
    const grid = gridRef.current;
    if (!mark || !grid) {
      placed.current = "";
      return;
    }
    const key = `${marked}:${a.y}-${a.m}`;
    if (key === placed.current) return;
    placed.current = key;
    const cell =
      marked === null
        ? null
        : grid.querySelector<HTMLElement>(`[data-day="${marked}"]`);
    if (!cell) {
      mark.dataset.shown = "false";
      return;
    }
    const glide = gliding && mark.dataset.shown === "true";
    if (!glide) mark.style.transition = "none";
    mark.style.translate = `${cell.offsetLeft}px ${cell.offsetTop}px`;
    mark.style.width = `${cell.offsetWidth}px`;
    mark.style.height = `${cell.offsetHeight}px`;
    if (!gliding) mark.dataset.shown = "true";
    if (!glide) {
      void mark.offsetWidth; // apply the jump before transitions come back
      mark.style.transition = "";
    }
    // A pick with no chosen day shown before: the mark appears in place.
    mark.dataset.shown = "true";
  });

  const firstYear = first !== null ? parts(first).y : null;
  const lastYear = last !== null ? parts(last).y : null;
  const yearOff = (y: number) =>
    (firstYear !== null && y < firstYear) ||
    (lastYear !== null && y > lastYear);
  const pageStart = Math.floor(yearFocus / YEARS_PER_PAGE) * YEARS_PER_PAGE;

  function showYears() {
    setYearFocus(a.y);
    setView("years");
  }

  function pickYear(y: number) {
    if (yearOff(y)) return;
    setActive(clamp(inMonth(y, a.m, parts(active).date)));
    setPage(null);
    setView("days");
  }

  /** Turns the page by `n` months, keeping the highlighted day's date. */
  function turnMonths(n: number) {
    setActive(inMonth(a.y, a.m + n, parts(active).date));
    setPage(null);
  }

  /** Moves the highlight from the keyboard; the page follows it into another month. */
  function step(by: (d: number) => number) {
    setActive(by);
    setPage(null);
  }

  function onYearKey(event: KeyboardEvent) {
    const { key } = event;
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -4,
      ArrowDown: 4,
      PageUp: -YEARS_PER_PAGE,
      PageDown: YEARS_PER_PAGE,
    };
    let handled = true;
    if (key in steps) setYearFocus((y) => y + (steps[key] ?? 0));
    else if (key === "Enter" || key === " ") pickYear(yearFocus);
    else if (key === "Escape") setView("days");
    else if (key === "Tab") {
      close(false);
      handled = false;
    } else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function onGridKey(event: KeyboardEvent) {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const { key } = event;
    if (gliding) {
      event.preventDefault();
      return;
    }
    let handled = true;
    if ((event.ctrlKey || event.metaKey) && key === "ArrowUp") showYears();
    else if (key in steps) step((d) => d + (steps[key] ?? 0));
    else if (key === "PageUp" || key === "PageDown")
      turnMonths(key === "PageUp" ? -1 : 1);
    else if (key === "Home") step((d) => d - parts(d).weekday);
    else if (key === "End") step((d) => d + 6 - parts(d).weekday);
    else if (key === "Enter" || key === " ") pick(active);
    // Esc first lets go of a start that was set, then closes.
    else if (key === "Escape") (anchor !== null ? setAnchor(null) : close());
    else if (
      (key === "Delete" || key === "Backspace") &&
      (range ? hasRange && anchor === null : selected !== null)
    ) {
      close();
      clear();
    } else if (key === "Tab") {
      close(false);
      handled = false;
    } else handled = false;
    if (handled) {
      // Keep Esc from closing a surrounding dialog.
      event.preventDefault();
      event.stopPropagation();
    }
  }

  // Under the field, right edges lined up; above it when there is more room there.
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const r = trigger.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - GAP - MARGIN;
    const above = r.top - GAP - MARGIN;
    const up = menu.offsetHeight > below && above > below;
    menu.classList.toggle("up", up);
    menu.style.top = up ? "auto" : `${r.bottom + GAP}px`;
    menu.style.bottom = up ? `${window.innerHeight - r.top + GAP}px` : "auto";
    const width = menu.offsetWidth;
    menu.style.left = `${Math.max(MARGIN, Math.min(r.right - width, window.innerWidth - width - MARGIN))}px`;
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, host, place]);

  // Focus goes into the calendar as it opens, so the arrows work at once.
  useEffect(() => {
    if (open && !leaving)
      (view === "years" ? yearsRef : gridRef).current?.focus({
        preventScroll: true,
      });
  }, [open, leaving, view]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      )
        close(false);
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, close, place]);

  // Under reduced motion no animation runs, so no animationend arrives: close on time.
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(finish, (gliding ? GLIDE_MS : 200) + 40);
    return () => window.clearTimeout(timer);
  }, [leaving, gliding, finish]);

  const years = view === "years";
  const prevOff = years
    ? firstYear !== null && pageStart - 1 < firstYear
    : first !== null && start - 1 < first;
  const nextOff = years
    ? lastYear !== null && pageStart + YEARS_PER_PAGE > lastYear
    : last !== null && firstOfMonth(a.y, a.m + 1) > last;
  const pageBy = (n: number) =>
    years
      ? setYearFocus((y) => y + n * YEARS_PER_PAGE)
      : turnMonths(n);
  const dayId = (d: number) => `${id}-d${d}`;

  // Range mode: each week has a band behind its days, grown and pulled back by its width.
  // A band that grows waits for the ones before it (nearer the start) to finish, so the fill
  // runs along the first week, then drops to the next, at one steady pace.
  const fillMs = reducedMotion() ? 0 : FILL_MS_PER_DAY;
  const settleMs = reducedMotion() ? 0 : FILL_SETTLE_MS;
  const bandCounts = useRef(new Map<string, number>());
  const bandFroms = useRef(new Map<string, number>());
  const bands: Band[] = weeks.map((_, w) => {
    const weekStart = gridStart + w * 7;
    const lo = span ? Math.max(span[0], weekStart) : 1;
    const hi = span ? Math.min(span[1], weekStart + 6) : 0;
    const key = `${a.y}-${a.m}-${w}`;
    const count = lo <= hi ? hi - lo + 1 : 0;
    return {
      key,
      count,
      from: count ? lo - weekStart : (bandFroms.current.get(key) ?? 0),
      before: bandCounts.current.get(key) ?? 0,
      ms: settleMs,
      delay: 0,
    };
  });
  let elapsed = 0;
  for (const band of backwards ? [...bands].reverse() : bands) {
    if (band.count <= band.before) continue;
    band.ms = (band.count - band.before) * fillMs;
    band.delay = elapsed;
    elapsed += band.ms;
  }
  // The day the pointer is on fills in as the band reaches it.
  const cursorBand = bands[Math.floor((active - gridStart) / 7)];
  const cursorWait = cursorBand && cursorBand.count > cursorBand.before ? cursorBand.delay + cursorBand.ms : 0;
  useLayoutEffect(() => {
    bandCounts.current = new Map(bands.map((b) => [b.key, b.count]));
    for (const b of bands) if (b.count) bandFroms.current.set(b.key, b.from);
  });

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={["select", "select-trigger", "date-trigger", className]
          .filter(Boolean)
          .join(" ")}
        style={style}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={showing}
        onClick={() => (showing ? close() : show())}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          show();
        }}
      >
        <span
          className={
            (range ? hasRange : selected !== null)
              ? "select-value"
              : "select-value select-placeholder"
          }
        >
          {range
            ? rangeStart !== null && rangeEnd !== null
              ? rangeInWords(rangeStart, rangeEnd)
              : rangeStart !== null
                ? `From ${inWords(rangeStart)}`
                : rangeEnd !== null
                  ? `Until ${inWords(rangeEnd)}`
                  : placeholder
            : selected !== null
              ? inWords(selected)
              : placeholder}
        </span>
        <CalendarDays className="select-icon" aria-hidden="true" />
      </button>
      {open && host
        ? createPortal(
            <div
              ref={menuRef}
              className={[
                "select-menu",
                "date-menu",
                leaving && "leaving",
                gliding && "gliding",
                projectColor && "tinted",
              ]
                .filter(Boolean)
                .join(" ")}
              style={
                projectColor
                  ? ({ "--tint": projectColorVar(projectColor) } as CSSProperties)
                  : undefined
              }
              role="dialog"
              aria-label={
                ariaLabel ? `${ariaLabel}: choose a date` : "Choose a date"
              }
              // Focus stays in the calendar when a day or a step is pressed.
              onMouseDown={(event) => event.preventDefault()}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              onAnimationEnd={(event) => {
                if (leaving && event.target === event.currentTarget) finish();
              }}
            >
              <div className="date-menu-head">
                <button
                  type="button"
                  className="date-menu-step"
                  tabIndex={-1}
                  aria-label={years ? "Previous years" : "Previous month"}
                  disabled={prevOff}
                  onClick={() => pageBy(-1)}
                >
                  <ChevronLeft aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="date-menu-title"
                  tabIndex={-1}
                  aria-live="polite"
                  aria-expanded={years}
                  aria-label={
                    years
                      ? "Back to the days"
                      : `${monthTitle(a.y, a.m)}, choose a year`
                  }
                  onClick={() => (years ? setView("days") : showYears())}
                >
                  {years
                    ? `${pageStart} – ${pageStart + YEARS_PER_PAGE - 1}`
                    : monthTitle(a.y, a.m)}
                </button>
                <button
                  type="button"
                  className="date-menu-step"
                  tabIndex={-1}
                  aria-label={years ? "Next years" : "Next month"}
                  disabled={nextOff}
                  onClick={() => pageBy(1)}
                >
                  <ChevronRight aria-hidden="true" />
                </button>
              </div>
              {years ? (
                <div
                  ref={yearsRef}
                  role="listbox"
                  className="date-years"
                  tabIndex={-1}
                  aria-label="Choose a year"
                  aria-activedescendant={`${id}-y${yearFocus}`}
                  onKeyDown={onYearKey}
                >
                  {Array.from(
                    { length: YEARS_PER_PAGE },
                    (_, i) => pageStart + i,
                  ).map((y) => (
                    <div
                      key={y}
                      id={`${id}-y${y}`}
                      role="option"
                      aria-selected={y === a.y}
                      aria-disabled={yearOff(y) || undefined}
                      className={[
                        "date-year",
                        y === a.y && "selected",
                        y === yearFocus && "active",
                        y === parts(today).y && "today",
                        yearOff(y) && "off",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onPointerEnter={() => !yearOff(y) && setYearFocus(y)}
                      onClick={() => pickYear(y)}
                    >
                      {y}
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  ref={gridRef}
                  role="grid"
                  className={[
                    "date-grid",
                    gliding && "gliding",
                    range && "range",
                    anchor !== null && "ranging",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  tabIndex={-1}
                  aria-label={monthTitle(a.y, a.m)}
                  aria-activedescendant={dayId(active)}
                  onKeyDown={onGridKey}
                  onPointerUp={(event) => {
                    // Letting go of a dragged end on another day drops it there. Letting go on
                    // the day it was pressed on is a click: the end stays picked up for the next.
                    const from = pressed.current;
                    pressed.current = null;
                    // The click after this release is still to come; clear the flag once it has.
                    window.setTimeout(() => (pressClick.current = false), 0);
                    const cell = (event.target as HTMLElement).closest<HTMLElement>(
                      "[data-day]",
                    );
                    const to = cell ? Number(cell.dataset.day) : null;
                    if (from === null || to === null || to === from || off(to))
                      return;
                    if (anchor !== null) finishRange(anchor, to);
                  }}
                >
                  {range ? null : (
                    <div
                      ref={markRef}
                      className={
                        marked !== null && marked === active
                          ? "date-mark active"
                          : "date-mark"
                      }
                      data-shown="false"
                      aria-hidden="true"
                    />
                  )}
                  <div role="row" className="date-row">
                    {WEEKDAYS.map((w) => (
                      <span
                        key={w}
                        role="columnheader"
                        className="date-weekday"
                      >
                        {w}
                      </span>
                    ))}
                  </div>
                  {weeks.map((week, w) => (
                    <div role="row" key={w} className="date-row">
                      {range && bands[w] ? (
                        <BandView band={bands[w]} backwards={backwards} />
                      ) : null}
                      {week.map((d) => {
                        const p = parts(d);
                        const inSpan = !!span && d >= span[0] && d <= span[1];
                        const edge = !!span && (d === span[0] || d === span[1]);
                        // The day under the pointer, once the fill has reached it.
                        const cursor = anchor !== null && d === active && d !== anchor;
                        const cls = [
                          "date-cell",
                          p.m !== a.m && "outside",
                          d === active && "active",
                          d === marked && "selected",
                          inSpan && "in-range",
                          edge && "edge",
                          cursor && "edge-cursor",
                          d === today && "today",
                          off(d) && "off",
                        ]
                          .filter(Boolean)
                          .join(" ");
                        return (
                          <div
                            key={d}
                            id={dayId(d)}
                            role="gridcell"
                            data-day={d}
                            style={
                              cursor && cursorWait
                                ? ({ "--wait": `${cursorWait}ms` } as CSSProperties)
                                : undefined
                            }
                            aria-selected={range ? inSpan : d === marked}
                            aria-disabled={off(d) || undefined}
                            aria-label={inWords(d)}
                            className={cls}
                            // A day of the month either side can be pointed at and picked
                            // (a range fills on into it); the page stays where it is.
                            onPointerEnter={() => {
                              if (off(d)) return;
                              setPage(start);
                              setActive(d);
                            }}
                            onPointerDown={(event) => {
                              if (event.button !== 0) return;
                              setPage(start);
                              if (grab(d)) {
                                pressed.current = d;
                                pressClick.current = true;
                              }
                            }}
                            onClick={() => {
                              if (!pressClick.current) pick(d);
                            }}
                          >
                            {p.date}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
              {range && !years ? (
                <div className="date-menu-foot">
                  {/* How long the range is: the chosen one, or the one being picked. A range
                      open at one end has no length. */}
                  <span className="date-range-count" role="status">
                    {span && (anchor !== null || (rangeStart !== null && rangeEnd !== null))
                      ? (
                        <RangeCount first={span[0]} last={span[1]} />
                      )
                      : null}
                  </span>
                  {range.openEnded && anchor !== null ? (
                    <>
                      <button
                        type="button"
                        className="button button-quiet button-small"
                        tabIndex={-1}
                        onClick={() => {
                          close();
                          range.onChange({ start: toIso(anchor), end: "" });
                        }}
                      >
                        No end date
                      </button>
                      <button
                        type="button"
                        className="button button-quiet button-small"
                        tabIndex={-1}
                        onClick={() => {
                          close();
                          range.onChange({ start: "", end: toIso(anchor) });
                        }}
                      >
                        No start date
                      </button>
                    </>
                  ) : null}
                </div>
              ) : selected !== null && !years ? (
                <div className="date-menu-foot">
                  <button
                    type="button"
                    className="button button-quiet button-small"
                    tabIndex={-1}
                    onClick={() => {
                      close();
                      clear();
                    }}
                  >
                    Clear
                  </button>
                </div>
              ) : null}
            </div>,
            host,
          )
        : null}
    </>
  );
}
