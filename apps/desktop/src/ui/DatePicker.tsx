// A date field with its own calendar, in the company design system's pattern ("Date and
// month pickers"), in place of the browser's date input, whose pop-up cannot be styled.
//
// The field looks like a dropdown (Select.tsx): the date in words ("December 1, 2026") with
// a calendar icon at its right, or a dim placeholder. Picking a different day glides the
// filled square from the old day to the new one while the calendar closes.
//
// The calendar is a menu card under the field, right edges lined up, above it when there
// is more room there: the month between two steps, a row of weekdays, then six weeks. The chosen day is filled, today has a dot, days
// of the months either side are faint, days outside `min`–`max` are faded.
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

/** The same day `n` months on (the month's last day when it has fewer). */
const byMonths = (d: number, n: number) => {
  const p = parts(d);
  return Math.min(
    firstOfMonth(p.y, p.m + n) + p.date - 1,
    firstOfMonth(p.y, p.m + n + 1) - 1,
  );
};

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

export function DatePicker({
  value,
  onChange,
  min,
  max,
  placeholder = "Choose a date",
  className,
  style,
  disabled,
  "aria-label": ariaLabel,
}: DatePickerProps) {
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
  const first = valid(min) ? toDay(min) : null;
  const last = valid(max) ? toDay(max) : null;
  const today = todayDay();
  const off = (d: number) =>
    (first !== null && d < first) || (last !== null && d > last);
  const clamp = (d: number) => Math.min(last ?? d, Math.max(first ?? d, d));

  // The highlighted day (what Enter picks); the calendar shows its month.
  const [active, setActive] = useState(selected ?? today);
  // The day the calendar shows as chosen. It runs ahead of `value` while the mark glides.
  const [marked, setMarked] = useState<number | null>(selected);
  const [gliding, setGliding] = useState(false);
  // Pressing the month's title swaps the days for a page of years; `yearFocus` is the highlighted one.
  const [view, setView] = useState<"days" | "years">("days");
  const [yearFocus, setYearFocus] = useState(0);
  const a = parts(active);
  const start = firstOfMonth(a.y, a.m);
  const gridStart = start - parts(start).weekday;
  const weeks = Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => gridStart + w * 7 + i),
  );
  const showing = open && !leaving;

  function show() {
    if (disabled) return;
    // Inside a modal <dialog> the calendar must live in the dialog, or it would sit under it.
    setHost(triggerRef.current?.closest("dialog") ?? document.body);
    setActive(selected ?? clamp(today));
    setMarked(selected);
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

  function pick(d: number) {
    if (off(d) || gliding) return;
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
    setActive(clamp(byMonths(active, (y - a.y) * 12)));
    setView("days");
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
    else if (key in steps) setActive((d) => d + (steps[key] ?? 0));
    else if (key === "PageUp" || key === "PageDown")
      setActive((d) => byMonths(d, key === "PageUp" ? -1 : 1));
    else if (key === "Home") setActive((d) => d - parts(d).weekday);
    else if (key === "End") setActive((d) => d + 6 - parts(d).weekday);
    else if (key === "Enter" || key === " ") pick(active);
    else if (key === "Escape") close();
    else if ((key === "Delete" || key === "Backspace") && selected !== null) {
      close();
      onChange("");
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
      : setActive((d) => byMonths(d, n));
  const dayId = (d: number) => `${id}-d${d}`;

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
            selected !== null
              ? "select-value"
              : "select-value select-placeholder"
          }
        >
          {selected !== null ? inWords(selected) : placeholder}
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
              ]
                .filter(Boolean)
                .join(" ")}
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
                  className={gliding ? "date-grid gliding" : "date-grid"}
                  tabIndex={-1}
                  aria-label={monthTitle(a.y, a.m)}
                  aria-activedescendant={dayId(active)}
                  onKeyDown={onGridKey}
                >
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
                      {week.map((d) => {
                        const p = parts(d);
                        const cls = [
                          "date-cell",
                          p.m !== a.m && "outside",
                          d === active && "active",
                          d === marked && "selected",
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
                            aria-selected={d === marked}
                            aria-disabled={off(d) || undefined}
                            aria-label={inWords(d)}
                            className={cls}
                            // Pointing at a day of the month either side does not turn the page.
                            onPointerEnter={() =>
                              !off(d) && p.m === a.m && setActive(d)
                            }
                            onClick={() => pick(d)}
                          >
                            {p.date}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
              {selected !== null && !years ? (
                <div className="date-menu-foot">
                  <button
                    type="button"
                    className="button button-quiet button-small"
                    tabIndex={-1}
                    onClick={() => {
                      close();
                      onChange("");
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
