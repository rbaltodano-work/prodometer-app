import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TabIndicator } from './TabIndicator';

function Tabs({ current }: { current: string }) {
  return (
    <nav className="tabs">
      {['overview', 'tasks'].map((id) => (
        <a key={id} className="tab" href={`#${id}`} aria-current={id === current ? 'page' : undefined}>
          {id}
        </a>
      ))}
      <TabIndicator active={current} />
    </nav>
  );
}

/** jsdom does no layout, so each tab is given a place to measure. */
function placeTabs(nav: Element) {
  nav.querySelectorAll<HTMLElement>('.tab').forEach((tab, i) => {
    Object.defineProperty(tab, 'offsetLeft', { configurable: true, value: 10 + i * 100 });
    Object.defineProperty(tab, 'offsetWidth', { configurable: true, value: 60 + i * 20 });
  });
}

describe('TabIndicator', () => {
  afterEach(cleanup);

  it('sits under the current tab and moves to the next one chosen', () => {
    const { container, rerender } = render(<Tabs current="overview" />);
    const nav = container.querySelector('nav')!;
    placeTabs(nav);
    rerender(<Tabs current="tasks" />);
    const bar = container.querySelector<HTMLElement>('.tab-indicator')!;
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(bar.style.transform).toBe('translateX(110px)');
    expect(bar.style.width).toBe('80px');

    rerender(<Tabs current="overview" />);
    expect(bar.style.transform).toBe('translateX(10px)');
    expect(bar.style.width).toBe('60px');
  });

  it('is not drawn when no tab is current', () => {
    const { container } = render(<Tabs current="none" />);
    expect(container.querySelector<HTMLElement>('.tab-indicator')!.style.display).toBe('none');
  });
});
