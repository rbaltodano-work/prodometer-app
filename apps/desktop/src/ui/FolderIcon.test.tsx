import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FolderIcon } from './FolderIcon';

describe('FolderIcon', () => {
  afterEach(cleanup);

  it('is an inline SVG with the three parts animations and colours address', () => {
    const { container } = render(<FolderIcon className="extra" aria-hidden="true" />);
    const svg = container.querySelector('svg');
    expect(svg?.classList.contains('folder-icon')).toBe(true);
    expect(svg?.classList.contains('extra')).toBe(true);
    for (const part of ['folder-back', 'folder-sheet', 'folder-front']) {
      expect(svg?.querySelectorAll(`:scope > g.${part}`)).toHaveLength(1);
    }
    // Colours come from CSS, not from attributes that would override it.
    expect(svg?.querySelector('[fill]:not(svg)')).toBeNull();
  });

  it('sets --folder-color from the color prop and keeps a given style', () => {
    const { container } = render(<FolderIcon color="#f0a060" style={{ opacity: 0.5 }} />);
    const svg = container.querySelector('svg');
    expect(svg?.style.getPropertyValue('--folder-color')).toBe('#f0a060');
    expect(svg?.style.opacity).toBe('0.5');
  });

  it('gives each icon its own filter ids', () => {
    const { container } = render(
      <>
        <FolderIcon />
        <FolderIcon />
      </>,
    );
    const ids = [...container.querySelectorAll('filter')].map((f) => f.id);
    expect(new Set(ids).size).toBe(4);
  });
});
