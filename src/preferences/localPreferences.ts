export function readPreference(key: string) {
  try {
    return window.localStorage.getItem(`parktrack.ui.${key}`);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string) {
  try {
    window.localStorage.setItem(`parktrack.ui.${key}`, value);
  } catch {
    // The preference still works in the current tab if storage is unavailable.
  }
}
