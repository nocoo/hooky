export const THEME_STORAGE_KEY = "hooky-theme";

/**
 * Apply a theme preference to the document root, color-scheme metadata,
 * and a non-sensitive localStorage hint used by theme-boot.js before first paint.
 *
 * @param {string} theme - "system" | "light" | "dark"
 */
export function applyTheme(theme) {
  const mode = theme === "light" || theme === "dark" ? theme : "system";
  if (mode === "system") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", mode);
  }
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute("content", mode === "system" ? "light dark" : mode);
  }
  try {
    if (mode === "system") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    /* Ignore storage failures in restricted contexts. */
  }
}
