// The Context tab's repository files, driven through the real screens against the
// stand-in with files held in memory.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { ClientProvider } from '../../app/client';
import { memoryDocumentFiles } from '../../services/memory/documentFiles';
import { MemoryClient } from '../../services/memory/memoryClient';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

/** Opens a file from the web: choose it, then Open. */
async function openFile(user: ReturnType<typeof userEvent.setup>, path: string) {
  await user.click(await screen.findByRole('button', { name: path }));
  await user.click(screen.getByRole('button', { name: 'Open' }));
}

async function setup() {
  const disk = memoryDocumentFiles();
  const client = new MemoryClient({ documents: disk });
  const { project } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS' });
  const repository = await client.addRepository(project.id, { name: 'atlas', localPath: 'C:\\work\\atlas' });
  disk.edit(repository.id, 'CLAUDE.md', '# Rules\n');
  disk.edit(repository.id, 'docs/overview.md', 'Overview\n');
  disk.edit(repository.id, 'notes/todo.md', 'Todo\n');
  disk.edit(repository.id, 'docs/guide.md', '# Guide\n\nHow the parcel atlas is put together, step by step.\n\n## Setup\n\nSee [the overview](overview.md) and `notes/todo.md`.\n');
  window.location.hash = `#/projects/${project.id}/context`;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ClientProvider client={client}>
        <App />
      </ClientProvider>
    </QueryClientProvider>,
  );
  return { disk, client, repository };
}

describe('repository files on the Context tab', () => {
  it('shows the file as it is on disk and saves an edit to it', async () => {
    const user = userEvent.setup();
    const { disk, repository } = await setup();

    await openFile(user, 'CLAUDE.md');
    const dialog = await screen.findByRole('dialog');
    expect((await within(dialog).findByLabelText('Contents of CLAUDE.md')).textContent).toBe('# Rules\n');

    await user.click(within(dialog).getByRole('button', { name: 'Edit' }));
    const editor = within(dialog).getByLabelText('Edit CLAUDE.md');
    await user.type(editor, 'Be careful.');
    const save = within(dialog).getByRole('button', { name: 'Save to disk' });
    expect(editor.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    await user.click(save);

    expect((await within(dialog).findByLabelText('Contents of CLAUDE.md')).textContent).toBe('# Rules\nBe careful.');
    expect(disk.text(repository.id, 'CLAUDE.md')).toBe('# Rules\nBe careful.');
  });

  it('does not overwrite a change made on disk meanwhile, and shows what saving would change', async () => {
    const user = userEvent.setup();
    const { disk, repository } = await setup();

    await openFile(user, 'CLAUDE.md');
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByLabelText('Contents of CLAUDE.md');
    await user.click(within(dialog).getByRole('button', { name: 'Edit' }));
    await user.type(within(dialog).getByLabelText('Edit CLAUDE.md'), 'Mine.');
    disk.edit(repository.id, 'CLAUDE.md', '# Rules\nFrom an agent.\n');

    await user.click(within(dialog).getByRole('button', { name: 'Save to disk' }));
    await within(dialog).findByText(/changed on disk after you opened it/);
    expect(disk.text(repository.id, 'CLAUDE.md')).toBe('# Rules\nFrom an agent.\n');

    await user.click(within(dialog).getByRole('button', { name: 'Compare with the current file' }));
    await within(dialog).findByText(/was changed on disk while you were editing it/);
    await user.click(within(dialog).getByRole('button', { name: 'Save my version to disk' }));
    await within(dialog).findByLabelText('Contents of CLAUDE.md');
    expect(disk.text(repository.id, 'CLAUDE.md')).toBe('# Rules\nMine.');
  });

  it('adds another Markdown file by hand', async () => {
    const user = userEvent.setup();
    await setup();
    await screen.findByRole('button', { name: 'CLAUDE.md' });
    expect(screen.queryByRole('button', { name: 'notes/todo.md' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show another file' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('notes/todo.md');
    await user.click(within(dialog).getByRole('button', { name: 'Show' }));
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('button', { name: 'notes/todo.md' })).toBeTruthy();
  });

  it('shows each file as a page with its name and opening lines, grouped by folder', async () => {
    const user = userEvent.setup();
    await setup();
    await user.click(await screen.findByRole('radio', { name: 'Pages' }));
    const guide = (await screen.findByRole('button', { name: 'docs/guide.md' })).closest('article')!;
    expect(guide.textContent).toContain('How the parcel atlas is put together, step by step.');
    expect(guide.querySelector('h3')!.textContent).toBe('guide.md');
    expect(guide.textContent).not.toContain('Setup');
    expect(guide.textContent).toContain('Links to 1');
    const docs = screen.getByRole('region', { name: 'atlas/docs' });
    expect(within(docs).getAllByRole('article')).toHaveLength(2);
    expect(within(screen.getByRole('region', { name: 'atlas' })).getByRole('button', { name: 'CLAUDE.md' })).toBeTruthy();
  });

  it('outlines the files a page links to while it is pointed at', async () => {
    const user = userEvent.setup();
    await setup();
    await user.click(await screen.findByRole('radio', { name: 'Pages' }));
    const guide = (await screen.findByRole('button', { name: 'docs/guide.md' })).closest('article')!;
    const overview = screen.getByRole('button', { name: 'docs/overview.md' }).closest('article')!;
    const rules = screen.getByRole('button', { name: 'CLAUDE.md' }).closest('article')!;
    await user.hover(guide);
    expect(overview.getAttribute('data-tie')).toBe('to');
    expect(overview.textContent).toContain('Linked from guide.md');
    expect(rules.getAttribute('data-tie')).toBeNull();
    await user.hover(overview);
    expect(guide.getAttribute('data-tie')).toBe('from');
    expect(guide.textContent).toContain('Links to overview.md');
  });

  it('shows the files as a web of their links: choosing one lights what it links to and outlines what links to it', async () => {
    const user = userEvent.setup();
    await setup();
    expect((await screen.findByRole('radio', { name: 'Web' })).getAttribute('aria-checked')).toBe('true');
    const guide = await screen.findByRole('button', { name: 'docs/guide.md' });
    const overview = screen.getByRole('button', { name: 'docs/overview.md' });
    const rules = screen.getByRole('button', { name: 'CLAUDE.md' });
    // The folder, the name, and how many files it links to.
    expect(guide.textContent).toBe('docs/guide.md1');
    // CLAUDE.md links to nothing, so each file starts its own tree; guide.md leads to overview.md.
    expect(document.querySelectorAll('.doc-web-line')).toHaveLength(1);

    await user.click(guide);
    expect(guide.getAttribute('aria-pressed')).toBe('true');
    expect(guide.getAttribute('data-state')).toBe('lit');
    expect(overview.getAttribute('data-state')).toBe('lit');
    expect(rules.getAttribute('data-state')).toBe('dim');
    const foot = document.querySelector('.doc-web-pick')!.textContent!;
    expect(foot).toContain('docs/guide.md: links to 1 file · linked from 0 files');
    expect(foot).toContain('also names 1 file not shown here');

    await user.click(overview);
    expect(guide.getAttribute('data-state')).toBe('from');
    expect(document.querySelector('.doc-web-line[data-state="from"]')).not.toBeNull();

    await user.keyboard('{Escape}');
    expect(overview.getAttribute('aria-pressed')).toBe('false');
    expect(guide.getAttribute('data-state')).toBeNull();
    expect((screen.getByRole('button', { name: 'Open' }) as HTMLButtonElement).disabled).toBe(true);

    // From the keyboard: Tab to a file, Enter chooses it, then Open.
    guide.focus();
    await user.keyboard('{Enter}');
    expect(guide.getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await within(await screen.findByRole('dialog')).findByLabelText('Contents of docs/guide.md');
  });

  it('zooms with the buttons, the keyboard and Ctrl+scroll, and pans with the arrow keys', async () => {
    const user = userEvent.setup();
    await setup();
    const canvas = await screen.findByRole('group', { name: /Files and their links/ });
    const world = canvas.querySelector<HTMLElement>('.doc-web-world')!;
    const level = () => screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent;
    expect(level()).toBe('100%');

    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(level()).toBe('125%');
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(level()).toBe('80%');
    await user.click(screen.getByRole('button', { name: /^Zoom 80%/ }));
    expect(level()).toBe('100%');

    canvas.focus();
    await user.keyboard('+');
    expect(level()).toBe('125%');
    await user.keyboard('0');
    expect(level()).toBe('100%');
    const before = world.style.transform;
    await user.keyboard('{ArrowLeft}');
    expect(world.style.transform).not.toBe(before);
    expect(world.style.transform).toMatch(/^translate\(60px(, 0px)?\)/);

    // Ctrl+scroll zooms (and is kept from zooming the page); plain scrolling is left alone.
    const plain = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    canvas.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    expect(level()).toBe('100%');
    const zoom = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => void canvas.dispatchEvent(zoom));
    expect(zoom.defaultPrevented).toBe(true);
    expect(Number(level()!.replace('%', ''))).toBeGreaterThan(100);
  });

  it('resets the view with R, on the canvas or with the pointer over the web, and leaves R alone elsewhere', async () => {
    const user = userEvent.setup();
    await setup();
    const canvas = await screen.findByRole('group', { name: /Files and their links/ });
    const world = canvas.querySelector<HTMLElement>('.doc-web-world')!;
    const level = () => screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent;
    const atStart = /^translate\(0px(, 0px)?\) scale\(1\)$/;
    const pressR = (target: Element) => {
      const event = new KeyboardEvent('keydown', { key: 'r', bubbles: true, cancelable: true });
      act(() => void target.dispatchEvent(event));
      return event.defaultPrevented;
    };

    // With focus on the canvas.
    canvas.focus();
    await user.keyboard('{ArrowLeft}+');
    expect(world.style.transform).not.toMatch(atStart);
    await user.keyboard('r');
    expect(world.style.transform).toMatch(atStart);
    expect(level()).toBe('100%');

    // With the pointer over the web and focus elsewhere (here the zoom button just clicked),
    // R is taken before the window's own R.
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(level()).toBe('125%');
    expect(pressR(screen.getByRole('button', { name: 'Zoom in' }))).toBe(true);
    expect(level()).toBe('100%');
    expect(world.style.transform).toMatch(atStart);
    expect(window.location.hash).toMatch(/\/context$/);

    // Once the pointer has left, R is the window's again: capture a request.
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    await user.hover(document.body);
    expect(level()).toBe('125%');
    pressR(document.body);
    expect(window.location.hash).toContain('new=request');
  });

  it('opens a file in the web with a double-click', async () => {
    const user = userEvent.setup();
    await setup();
    await user.dblClick(await screen.findByRole('button', { name: 'docs/overview.md' }));
    await within(await screen.findByRole('dialog')).findByLabelText('Contents of docs/overview.md');
  });

  it('switches between the web and the pages from the keyboard', async () => {
    const user = userEvent.setup();
    await setup();
    const web = await screen.findByRole('radio', { name: 'Web' });
    web.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Pages' }).getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Pages' }));
    expect(screen.getByRole('button', { name: 'docs/guide.md' }).closest('article')).not.toBeNull();
    await user.keyboard('{Home}');
    expect(screen.getByRole('button', { name: 'docs/guide.md' }).closest('article')).toBeNull();
  });

  it('lists related files in the open file and moves between them', async () => {
    const user = userEvent.setup();
    await setup();
    await openFile(user, 'docs/guide.md');
    let dialog = await screen.findByRole('dialog');
    await within(dialog).findByLabelText('Contents of docs/guide.md');
    await user.click(within(dialog).getByText('Related files'));
    // notes/todo.md is named but not shown here, so it can be shown from here.
    expect(within(dialog).getByText('notes/todo.md')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Show here' }));
    expect(await within(dialog).findByRole('button', { name: 'notes/todo.md' })).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'docs/overview.md' }));
    dialog = await screen.findByRole('dialog');
    await within(dialog).findByLabelText('Contents of docs/overview.md');
    await user.click(within(dialog).getByText('Related files'));
    await user.click(within(dialog).getByRole('button', { name: 'docs/guide.md' }));
    await within(await screen.findByRole('dialog')).findByLabelText('Contents of docs/guide.md');
  });

  it('asks before discarding an unsaved edit', async () => {
    const user = userEvent.setup();
    const { disk, repository } = await setup();
    await openFile(user, 'docs/overview.md');
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByLabelText('Contents of docs/overview.md');
    await user.click(within(dialog).getByRole('button', { name: 'Edit' }));
    await user.type(within(dialog).getByLabelText('Edit docs/overview.md'), 'x');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).getByText(/are not saved/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByLabelText('Edit docs/overview.md')).toBeTruthy();
    expect(disk.text(repository.id, 'docs/overview.md')).toBe('Overview\n');
  });
});
