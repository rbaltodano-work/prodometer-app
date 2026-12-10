import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusDots, projectStatusDots } from './StatusDots';

describe('projectStatusDots', () => {
  it('shows only what a project has, orange before red', () => {
    expect(projectStatusDots({ blocked: 0, overdue: 0 })).toEqual([]);
    expect(projectStatusDots({ blocked: 2, overdue: 0 })).toEqual([{ tone: 'blocked', count: 2, label: '2 blocked tasks' }]);
    expect(projectStatusDots({ blocked: 1, overdue: 3 })).toEqual([
      { tone: 'attention', count: 3, label: '3 overdue tasks' },
      { tone: 'blocked', count: 1, label: '1 blocked task' },
    ]);
  });
});

describe('StatusDots', () => {
  it('renders nothing when there is nothing to show', () => {
    const { container } = render(<StatusDots dots={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('draws one numbered circle per dot, in order, and reads each out in words', () => {
    const { container } = render(<StatusDots dots={projectStatusDots({ blocked: 1, overdue: 3 })} />);
    const dots = [...container.querySelectorAll('.status-dot')];
    expect(dots.map((d) => d.className)).toEqual(['status-dot status-dot-attention', 'status-dot status-dot-blocked']);
    expect(dots.map((d) => d.querySelector('.visually-hidden')?.textContent)).toEqual(['3 overdue tasks', '1 blocked task']);
    expect(dots.map((d) => d.getAttribute('title'))).toEqual(['3 overdue tasks', '1 blocked task']);
  });
});
