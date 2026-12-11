/**
 * Safe localStorage access.
 *
 * The desktop WebView normally allows localStorage, but a locked-down profile
 * can throw on access. Preferences must never be able to break the application,
 * so every operation degrades to a no-op.
 */
export const ls = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      /* preferences are best-effort */
    }
  },
  remove(key: string): void {
    try {
      window.localStorage.removeItem(key)
    } catch {
      /* preferences are best-effort */
    }
  },
}
