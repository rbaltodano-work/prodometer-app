// The app was called Houston until 2026-12-10, and its browser storage keys began with
// "houston.". This moves those values to the "prodometer." names once, so that a theme,
// layout or preview workspace saved under the old name is kept. A value already saved
// under the new name wins. Remove this after everyone has opened the app once.

const OLD = 'houston.';
const NEW = 'prodometer.';

export function moveLegacyKeys(store: Storage): void {
  try {
    const old: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key?.startsWith(OLD)) old.push(key);
    }
    for (const key of old) {
      const renamed = NEW + key.slice(OLD.length);
      const value = store.getItem(key);
      if (value !== null && store.getItem(renamed) === null) store.setItem(renamed, value);
      store.removeItem(key);
    }
  } catch {
    // Storage can be unavailable (private windows, blocked cookies). Nothing to move then.
  }
}
