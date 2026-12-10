// Asks the dev server (preview-folder.mjs) to show the computer's own "choose a folder"
// window, because a web page cannot learn the full path of a folder by itself. Without the
// dev server (a static build) there is no picker, and the interface hides its Browse button.

export const FOLDER_PATH = '/__prodometer/pick-folder';
const HEADERS = { 'x-prodometer-store': '1' };

export interface FolderPicker {
  /** Shows the folder window, starting at `start` when it is a full path. Resolves to the chosen path, or null when cancelled. */
  pick(start?: string): Promise<string | null>;
}

type Fetch = typeof fetch;

/** Opens the picker, or resolves to null when no dev server offers one on this computer. */
export async function openFolderPicker(fetchImpl: Fetch = (input, init) => fetch(input, init)): Promise<FolderPicker | null> {
  let response: Response;
  try {
    response = await fetchImpl(FOLDER_PATH, { headers: HEADERS, cache: 'no-store' });
  } catch {
    return null;
  }
  if (!response.ok || !(response.headers.get('Content-Type') ?? '').includes('application/json')) return null;
  const body = (await response.json()) as { available?: unknown };
  if (body.available !== true) return null;

  return {
    async pick(start) {
      let result: Response;
      try {
        result = await fetchImpl(FOLDER_PATH, {
          method: 'POST',
          headers: { ...HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ start: start ?? '' }),
          cache: 'no-store',
        });
      } catch {
        throw new Error('The dev server did not answer. Is it still running?');
      }
      const found = (await result.json().catch(() => ({}))) as { path?: unknown; error?: string };
      if (!result.ok) throw new Error(found.error ?? `The dev server answered ${result.status}.`);
      return typeof found.path === 'string' && found.path !== '' ? found.path : null;
    },
  };
}
