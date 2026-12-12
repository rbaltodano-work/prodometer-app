import { describe, expect, it } from 'vitest';
import { WORKSPACE_ICON_NAMES } from '../../domain/types';
import rust from '../../../../../crates/prodometer-core/src/domain/workspace.rs?raw';
import { defaultWorkspaceIcon } from './workspaceIcon';

describe('defaultWorkspaceIcon', () => {
  it('gives a common name a fitting icon and any other the briefcase', () => {
    // The same cases as `a_common_name_gets_a_fitting_icon_and_others_the_briefcase` in prodometer-core.
    const cases: Array<[string, string]> = [
      ['Work', 'briefcase'],
      ['  work  ', 'briefcase'],
      ['Day job', 'briefcase'],
      ['Client work', 'briefcase'],
      ['Personal', 'user'],
      ['personal projects', 'user'],
      ['Home', 'home'],
      ['Family', 'home'],
      ['School', 'school'],
      ['Side projects', 'rocket'],
      ['Home lab', 'home'],
      ['R&D lab', 'flask'],
      ['Travel', 'plane'],
      ['Photography', 'camera'],
      ['Acme', 'briefcase'],
      ['', 'briefcase'],
      ['Workshop', 'wrench'],
    ];
    for (const [name, icon] of cases) expect(defaultWorkspaceIcon(name), name).toBe(icon);
  });

  it('lists the icons the Rust rules list, in the same order', () => {
    const block = /WORKSPACE_ICONS: \[&str; \d+\] = \[([^\]]*)\]/.exec(rust)?.[1] ?? '';
    expect([...block.matchAll(/"([a-z]+)"/g)].map((m) => m[1])).toEqual([...WORKSPACE_ICON_NAMES]);
  });

  it('has the same words for each icon as the Rust rules', () => {
    const table = /NAME_HINTS: \[[^=]*\] = \[([\s\S]*?)\n\];/.exec(rust)?.[1] ?? '';
    const rustHints = [...table.matchAll(/\(\s*"([a-z]+)",\s*&\[([^\]]*)\]/g)].map((m) => [m[1], [...(m[2] ?? '').matchAll(/"([a-z]+)"/g)].map((w) => w[1])]);
    expect(rustHints.length).toBeGreaterThan(10);
    // Probe every word: it must give the same icon in both rule sets.
    for (const [, words] of rustHints) {
      for (const word of words as string[]) {
        const first = rustHints.find(([, list]) => (list as string[]).includes(word));
        expect(defaultWorkspaceIcon(word), word).toBe(first?.[0]);
      }
    }
  });
});
