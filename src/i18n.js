/**
 * Return the current extension UI locale as a BCP 47 tag (e.g. "zh-CN", "en").
 *
 * @returns {string}
 */
export function getUiLocale() {
  const uiLocale = chrome.i18n?.getMessage?.("@@ui_locale");
  const raw =
    (uiLocale && !uiLocale.startsWith("@@") ? uiLocale : "") ||
    chrome.i18n?.getUILanguage?.() ||
    "en";
  return raw.replace(/_/g, "-");
}

/**
 * Apply i18n translations to all elements with data-i18n attributes.
 *
 * Supported attribute formats:
 *   data-i18n="messageName"              → sets textContent
 *   data-i18n-placeholder="messageName"  → sets placeholder attribute
 *   data-i18n-title="messageName"        → sets title attribute
 *   data-i18n-aria-label="messageName"   → sets aria-label attribute
 */
export function applyI18n() {
  document.documentElement.lang = getUiLocale();

  for (const el of document.querySelectorAll("[data-i18n]")) {
    const key = el.getAttribute("data-i18n");
    const msg = chrome.i18n.getMessage(key);
    if (msg) el.textContent = msg;
  }

  for (const el of /** @type {NodeListOf<HTMLInputElement>} */ (
    document.querySelectorAll("[data-i18n-placeholder]")
  )) {
    const key = el.getAttribute("data-i18n-placeholder");
    const msg = chrome.i18n.getMessage(key);
    if (msg) el.placeholder = msg;
  }

  for (const el of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll("[data-i18n-title]")
  )) {
    const key = el.getAttribute("data-i18n-title");
    const msg = chrome.i18n.getMessage(key);
    if (msg) el.title = msg;
  }

  for (const el of document.querySelectorAll("[data-i18n-aria-label]")) {
    const msg = chrome.i18n.getMessage(el.getAttribute("data-i18n-aria-label"));
    if (msg) el.setAttribute("aria-label", msg);
  }
}

/**
 * Get a translated message by key, with optional substitutions.
 *
 * @param {string} key - Message key from messages.json
 * @param {string|string[]} [substitutions] - Substitution values
 * @returns {string}
 */
export function t(key, substitutions) {
  return chrome.i18n.getMessage(key, substitutions) || key;
}
