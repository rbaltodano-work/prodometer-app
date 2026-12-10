// Interface tests for the Overview greeting and the name in Settings. Like App.test.tsx they
// drive the real screens against the in-browser stand-in.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { ClientProvider } from '../../app/client';
import { forgetDisplayName } from '../../app/displayName';
import { forgetLayouts } from '../../app/overviewLayout';
import { MemoryClient } from '../../services/memory/memoryClient';

afterEach(() => {
  cleanup();
  window.location.hash = '';
  window.localStorage.clear();
  forgetLayouts();
  forgetDisplayName();
});

function renderApp(hash = '#/') {
  window.location.hash = hash;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ClientProvider client={new MemoryClient()}>
        <App />
      </ClientProvider>
    </QueryClientProvider>,
  );
}

/** The Settings field, by its label; the label also holds the field's hint. */
const settingsField = () => screen.findByLabelText<HTMLInputElement>(/^Your name/, { selector: '.field input' });
/** The name on the Overview: a field drawn as text. */
const nameField = () => screen.findByRole<HTMLInputElement>('textbox', { name: 'Your name' });
const greeting = () => document.querySelector('.greeting')?.textContent;

describe('greeting', () => {
  it('greets by the default name, for the time of day', async () => {
    renderApp();
    expect((await nameField()).value).toBe('Ryan');
    expect(greeting()).toMatch(/^Good (morning|afternoon|evening), $/);
  });

  it('takes a new name typed straight into it, and Settings shows the same name', async () => {
    const user = userEvent.setup();
    renderApp();
    const field = await nameField();
    await user.click(field);
    expect(document.activeElement).toBe(field);
    await user.clear(field);
    await user.type(field, 'Sam{Enter}');
    expect(document.activeElement).not.toBe(field);
    expect(field.value).toBe('Sam');

    window.location.hash = '#/settings';
    expect((await settingsField()).value).toBe('Sam');
  });

  it('saves when it loses focus, from the keyboard too', async () => {
    const user = userEvent.setup();
    renderApp();
    const field = await nameField();
    field.focus();
    await user.keyboard('{End} Lee');
    await user.tab();
    window.location.hash = '#/settings';
    expect((await settingsField()).value).toBe('Ryan Lee');
  });

  it('puts the name back on Escape', async () => {
    const user = userEvent.setup();
    renderApp();
    const field = await nameField();
    await user.click(field);
    await user.type(field, 'Nobody{Escape}');
    expect(field.value).toBe('Ryan');
    expect(document.activeElement).not.toBe(field);
  });

  it('follows a name typed in Settings, and asks for one when it is cleared', async () => {
    const user = userEvent.setup();
    renderApp('#/settings');
    const field = await settingsField();
    await user.clear(field);
    await user.type(field, 'Alex');
    window.location.hash = '#/';
    await waitFor(async () => expect((await nameField()).value).toBe('Alex'));

    window.location.hash = '#/settings';
    await user.clear(await settingsField());
    window.location.hash = '#/';
    const empty = await screen.findByPlaceholderText('your name');
    expect((empty as HTMLInputElement).value).toBe('');
  });
});
