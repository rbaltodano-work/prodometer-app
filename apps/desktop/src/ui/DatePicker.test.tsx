import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Field } from './components';
import { DatePicker, DateRangePicker } from './DatePicker';
import { ProjectColorProvider } from './ProjectColor';

function Harness({ initial = '2026-12-01', min, max, onChange }: { initial?: string; min?: string; max?: string; onChange?: (iso: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <Field label="Due date">
      <DatePicker
        value={value}
        min={min}
        max={max}
        onChange={(iso) => {
          setValue(iso);
          onChange?.(iso);
        }}
      />
    </Field>
  );
}

afterEach(cleanup);

describe('DatePicker', () => {
  it('shows the date in words, named by its field', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Due date' }).textContent).toBe('December 1, 2026');
  });

  it('shows a placeholder when empty', () => {
    render(<Harness initial="" />);
    expect(screen.getByRole('button', { name: 'Due date' }).textContent).toBe('Choose a date');
  });

  it('opens on the chosen month and picks a day with the pointer', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    expect(screen.getByRole('grid', { name: 'December 2026' })).toBeTruthy();
    expect(screen.getByRole('gridcell', { name: 'December 1, 2026' }).getAttribute('aria-selected')).toBe('true');
    await user.click(screen.getByRole('gridcell', { name: 'December 15, 2026' }));
    expect(onChange).toHaveBeenCalledWith('2026-12-15');
    expect(screen.queryByRole('grid')).toBeNull();
    expect(screen.getByRole('button', { name: 'Due date' }).textContent).toBe('December 15, 2026');
  });

  it('opens a year list from the title and keeps the month and day', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(screen.getByRole('button', { name: 'December 2026, choose a year' }));
    expect(screen.queryByRole('grid')).toBeNull();
    await user.click(screen.getByRole('option', { name: '2025' }));
    expect(screen.getByRole('grid', { name: 'December 2025' })).toBeTruthy();
    await user.click(screen.getByRole('gridcell', { name: 'December 5, 2025' }));
    expect(onChange).toHaveBeenCalledWith('2025-12-05');
  });

  it('moves by day, week and month from the keyboard', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.keyboard('{ArrowRight}{ArrowDown}{PageDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('2027-01-09');
  });

  it('turns the month with the steps', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('grid', { name: 'January 2027' })).toBeTruthy();
  });

  it('points at and picks a day of the next month without turning the page', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    const jan2 = screen.getByRole('gridcell', { name: 'January 2, 2027' });
    await user.hover(jan2);
    expect(screen.getByRole('grid', { name: 'December 2026' })).toBeTruthy();
    expect(jan2.classList.contains('active')).toBe(true);
    await user.click(jan2);
    expect(onChange).toHaveBeenCalledWith('2027-01-02');
  });

  it('turns one month on from a day of the next month', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.hover(screen.getByRole('gridcell', { name: 'January 2, 2027' }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('grid', { name: 'January 2027' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    await user.hover(screen.getByRole('gridcell', { name: 'November 30, 2026' }));
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('grid', { name: 'November 2026' })).toBeTruthy();
  });

  it('does not pick a day outside the allowed range', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness min="2026-12-10" initial="" onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(screen.getByRole('gridcell', { name: 'December 5, 2026' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('clears the date', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenCalledWith('');
    expect(screen.getByRole('button', { name: 'Due date' }).textContent).toBe('Choose a date');
  });

  describe('as a range', () => {
    function RangeHarness({ onChange, initial = { start: '', end: '' } }: { onChange?: (r: { start: string; end: string }) => void; initial?: { start: string; end: string } }) {
      const [range, setRange] = useState(initial);
      return (
        <Field label="Days">
          <DateRangePicker
            start={range.start}
            end={range.end}
            onChange={(r) => {
              setRange(r);
              onChange?.(r);
            }}
          />
        </Field>
      );
    }
    const cell = (name: string) => screen.getByRole('gridcell', { name });
    const filled = () => Array.from(document.querySelectorAll<HTMLElement>('.date-band[data-on="true"]'));
    const days = (name: RegExp) => screen.getAllByRole('gridcell').filter((c) => c.getAttribute('aria-selected') === 'true' && name.test(c.getAttribute('aria-label') ?? ''));
    /** The footer's counter: the length at one end, the business days at the other. */
    const count = () => Array.from(screen.getByRole('status').children).map((c) => c.textContent);

    it('shows the range in the field', () => {
      render(<RangeHarness initial={{ start: '2026-12-01', end: '2026-12-15' }} />);
      expect(screen.getByRole('button', { name: 'Days' }).textContent).toBe('Dec 1 – Dec 15, 2026');
    });

    it('sets the start on the first click and fills week by week toward the pointer', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      expect(count()).toEqual([]);
      await user.click(cell('December 3, 2026'));
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole('grid', { name: 'December 2026' })).toBeTruthy();
      expect(count()).toEqual(['1 Day', 'or 1 Business Day']);

      // Directly under the start: the rest of that week, then the start's column in the next.
      await user.hover(cell('December 10, 2026'));
      expect(count()).toEqual(['1 Week & 1 Day', 'or 6 Business Days']);
      const [first, second, ...more] = filled();
      expect(more).toHaveLength(0);
      expect(first?.style.getPropertyValue('--from')).toBe('4');
      expect(first?.style.getPropertyValue('--count')).toBe('3');
      expect(second?.style.getPropertyValue('--from')).toBe('0');
      expect(second?.style.getPropertyValue('--count')).toBe('5');
      // The second week waits for the first to finish.
      expect(first?.style.getPropertyValue('--delay')).toBe('0ms');
      expect(second?.style.getPropertyValue('--delay')).toBe(first?.style.getPropertyValue('--ms'));
      expect(days(/December/).map((c) => c.getAttribute('aria-label'))).toContain('December 7, 2026');
    });

    it('rolls the footer numbers as the range changes', async () => {
      const user = userEvent.setup();
      render(<RangeHarness />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.click(cell('December 3, 2026'));
      expect(document.querySelector('.date-range-count .ticker-rolling')).toBeNull();
      await user.hover(cell('December 10, 2026'));
      // 1 business day became 6; the words still read as one line of text.
      expect(document.querySelector('.date-range-business .ticker-rolling')).not.toBeNull();
      expect(count()).toEqual(['1 Week & 1 Day', 'or 6 Business Days']);
    });

    it('sets the end with the second click, earlier day first', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.click(cell('December 20, 2026'));
      await user.hover(cell('December 9, 2026'));
      await user.click(cell('December 9, 2026'));
      expect(onChange).toHaveBeenCalledWith({ start: '2026-12-09', end: '2026-12-20' });
      expect(screen.queryByRole('grid')).toBeNull();
      expect(screen.getByRole('button', { name: 'Days' }).textContent).toBe('Dec 9 – Dec 20, 2026');
    });

    it('fills on into the next month and ends there', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.click(cell('December 28, 2026'));
      await user.hover(cell('January 2, 2027'));
      expect(screen.getByRole('grid', { name: 'December 2026' })).toBeTruthy();
      expect(days(/2027/).map((c) => c.getAttribute('aria-label'))).toEqual(['January 1, 2027', 'January 2, 2027']);
      await user.click(cell('January 2, 2027'));
      expect(onChange).toHaveBeenCalledWith({ start: '2026-12-28', end: '2027-01-02' });
    });

    it('starts a range on a day of the month before without turning the page', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.click(cell('November 30, 2026'));
      expect(screen.getByRole('grid', { name: 'December 2026' })).toBeTruthy();
      await user.click(cell('December 4, 2026'));
      expect(onChange).toHaveBeenCalledWith({ start: '2026-11-30', end: '2026-12-04' });
    });

    it('takes one day as a range when the same day is clicked twice', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.click(cell('December 8, 2026'));
      await user.click(cell('December 8, 2026'));
      expect(onChange).toHaveBeenCalledWith({ start: '2026-12-08', end: '2026-12-08' });
    });

    it('works from the keyboard, and Escape lets go of the start before closing', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} initial={{ start: '2026-12-01', end: '2026-12-02' }} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.keyboard('{Enter}{ArrowDown}{ArrowRight}');
      expect(count()).toEqual(['1 Week & 1 Day', 'or 6 Business Days']);
      await user.keyboard('{Escape}');
      expect(count()).toEqual(['2 Days', 'or 2 Business Days']);
      expect(onChange).not.toHaveBeenCalled();
      // The highlighted day stays where it was (Dec 9), so the next pick starts there.
      await user.keyboard('{Enter}{ArrowDown}{ArrowRight}{Enter}');
      expect(onChange).toHaveBeenCalledWith({ start: '2026-12-09', end: '2026-12-17' });
    });

    it('does not start or end on a day outside the allowed days', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      function Limited() {
        const [r, setR] = useState({ start: '', end: '' });
        return <Field label="Days"><DateRangePicker start={r.start} end={r.end} max="2026-12-10" onChange={(n) => { setR(n); onChange(n); }} /></Field>;
      }
      render(<Limited />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.click(cell('December 12, 2026'));
      expect(count()).toEqual([]);
    });

    const chosen = { start: '2026-12-03', end: '2026-12-10' };

    it('drags the start past the end, so the old end becomes the start', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} initial={chosen} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.pointer([
        { keys: '[MouseLeft>]', target: cell('December 3, 2026') },
        { target: cell('December 14, 2026') },
        { keys: '[/MouseLeft]', target: cell('December 14, 2026') },
      ]);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith({ start: '2026-12-10', end: '2026-12-14' });
    });

    it('drags the end earlier or later', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} initial={chosen} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.pointer([
        { keys: '[MouseLeft>]', target: cell('December 10, 2026') },
        { target: cell('December 16, 2026') },
        { keys: '[/MouseLeft]', target: cell('December 16, 2026') },
      ]);
      expect(onChange).toHaveBeenLastCalledWith({ start: '2026-12-03', end: '2026-12-16' });
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.pointer([
        { keys: '[MouseLeft>]', target: cell('December 16, 2026') },
        { target: cell('December 1, 2026') },
        { keys: '[/MouseLeft]', target: cell('December 1, 2026') },
      ]);
      // The end taken before the start: the start (Dec 3) is the one left in place.
      expect(onChange).toHaveBeenLastCalledWith({ start: '2026-12-01', end: '2026-12-03' });
    });

    it('keeps an end picked up when it is clicked, for the next click to drop', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} initial={chosen} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.click(cell('December 10, 2026'));
      expect(onChange).not.toHaveBeenCalled();
      expect(count()).toEqual(['1 Week & 1 Day', 'or 6 Business Days']);
      await user.click(cell('December 20, 2026'));
      expect(onChange).toHaveBeenCalledWith({ start: '2026-12-03', end: '2026-12-20' });
    });

    it('picks up an end with Enter and drops it with Enter', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} initial={chosen} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      // The calendar opens on the start (Dec 3).
      await user.keyboard('{Enter}{ArrowDown}{ArrowDown}{Enter}');
      expect(onChange).toHaveBeenCalledWith({ start: '2026-12-10', end: '2026-12-17' });
    });

    it('still starts a new range from a day that is not an end', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} initial={chosen} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.click(cell('December 5, 2026'));
      await user.click(cell('December 7, 2026'));
      expect(onChange).toHaveBeenCalledWith({ start: '2026-12-05', end: '2026-12-07' });
    });

    it('keeps just a start or just an end when the range may be open', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      function Open() {
        const [r, setR] = useState({ start: '', end: '' });
        return (
          <Field label="Days">
            <DateRangePicker
              openEnded
              start={r.start}
              end={r.end}
              onChange={(n) => {
                setR(n);
                onChange(n);
              }}
            />
          </Field>
        );
      }
      render(<Open />);
      // No such choice before a first day is set.
      await user.click(screen.getByRole('button', { name: 'Days' }));
      expect(screen.queryByRole('button', { name: 'No end date' })).toBeNull();
      await user.click(cell('December 8, 2026'));
      await user.click(screen.getByRole('button', { name: 'No end date' }));
      expect(onChange).toHaveBeenLastCalledWith({ start: '2026-12-08', end: '' });
      expect(screen.getByRole('button', { name: 'Days' }).textContent).toBe('From December 8, 2026');
      await user.click(screen.getByRole('button', { name: 'Days' }));
      // A range open at one end has no length to count.
      expect(count()).toEqual([]);
      await user.click(cell('December 20, 2026'));
      await user.click(screen.getByRole('button', { name: 'No start date' }));
      expect(onChange).toHaveBeenLastCalledWith({ start: '', end: '2026-12-20' });
      expect(screen.getByRole('button', { name: 'Days' }).textContent).toBe('Until December 20, 2026');
    });

    it('does not offer open ends unless asked', async () => {
      const user = userEvent.setup();
      render(<RangeHarness />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      await user.click(cell('December 8, 2026'));
      expect(screen.queryByRole('button', { name: 'No end date' })).toBeNull();
    });

    it('clears both days with Delete, and has no Clear button', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<RangeHarness onChange={onChange} initial={{ start: '2026-12-01', end: '2026-12-05' }} />);
      await user.click(screen.getByRole('button', { name: 'Days' }));
      expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
      await user.keyboard('{Delete}');
      expect(onChange).toHaveBeenCalledWith({ start: '', end: '' });
      expect(screen.getByRole('button', { name: 'Days' }).textContent).toBe('Choose dates');
    });
  });

  describe('in a project', () => {
    const menu = () => screen.getByRole('dialog');

    it('takes on the folder colour of the project', async () => {
      const user = userEvent.setup();
      render(
        <ProjectColorProvider color="green">
          <Harness />
        </ProjectColorProvider>,
      );
      await user.click(screen.getByRole('button', { name: 'Due date' }));
      expect(menu().classList.contains('tinted')).toBe(true);
      expect(menu().style.getPropertyValue('--tint')).toBe('var(--project-color-green)');
    });

    it('does the same for a range', async () => {
      const user = userEvent.setup();
      render(
        <ProjectColorProvider color="purple">
          <Field label="Days">
            <DateRangePicker start="" end="" onChange={() => undefined} />
          </Field>
        </ProjectColorProvider>,
      );
      await user.click(screen.getByRole('button', { name: 'Days' }));
      expect(menu().style.getPropertyValue('--tint')).toBe('var(--project-color-purple)');
    });

    it('stays neutral outside a project, and keeps the outer colour when given none', async () => {
      const user = userEvent.setup();
      const { unmount } = render(<Harness />);
      await user.click(screen.getByRole('button', { name: 'Due date' }));
      expect(menu().classList.contains('tinted')).toBe(false);
      unmount();
      render(
        <ProjectColorProvider color="red">
          <ProjectColorProvider color={undefined}>
            <Harness />
          </ProjectColorProvider>
        </ProjectColorProvider>,
      );
      await user.click(screen.getByRole('button', { name: 'Due date' }));
      expect(menu().style.getPropertyValue('--tint')).toBe('var(--project-color-red)');
    });
  });

  it('closes on Escape without a change', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.keyboard('{ArrowRight}{Escape}');
    expect(screen.queryByRole('grid')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
