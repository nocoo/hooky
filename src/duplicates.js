import { previewRequest } from "./webhook.js";

export const RECENT_SENDS_KEY = "hookyRecentSends";
export const CAPTURE_LIFETIME = 60000;
const recent = new Map();
const captures = new Map();
let loaded;
let writes = Promise.resolve();

function deleteEntry(entries, key) {
  const entry = entries.get(key);
  if (entry?.timer) clearTimeout(entry.timer);
  entries.delete(key);
}

function prune(entries, limit) {
  const now = Date.now();
  for (const [key, entry] of entries) {
    if (entry.expiresAt <= now) deleteEntry(entries, key);
  }
  while (entries.size > limit) deleteEntry(entries, entries.keys().next().value);
}

async function readRecentFromSession() {
  try {
    const data = await chrome.storage.session.get(RECENT_SENDS_KEY);
    const list =
      /** @type {Array<{fingerprint: string, result: Record<string, any>, expiresAt: number}>} */ (
        data[RECENT_SENDS_KEY] || []
      );
    for (const entry of list) {
      if (entry.result.state === "sending") {
        entry.result = {
          ...entry.result,
          ok: false,
          state: "unknown",
          error: "requestUnconfirmed",
        };
      }
      recent.set(entry.fingerprint, entry);
    }
    prune(recent, 50);
  } catch (error) {
    loaded = null;
    throw error;
  }
}

async function loadRecent() {
  if (!loaded) loaded = readRecentFromSession();
  await loaded;
}

export function clearRecentCache() {
  recent.clear();
  loaded = null;
}

export async function requestFingerprint(key) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function findRecent(fingerprint, windowSeconds) {
  await loadRecent();
  await writes;
  prune(recent, 50);
  const result = recent.get(fingerprint)?.result;
  return result && Date.now() - (result.finishedAt || result.startedAt) < windowSeconds * 1000
    ? result
    : null;
}

/** Persist pending identity before opted-in sends, so worker restarts cannot silently replay them. */
export async function rememberSend(fingerprint, result, windowSeconds) {
  await loadRecent();
  const prev = writes;
  const task = (async () => {
    await prev;
    const previous = recent.get(fingerprint);
    recent.delete(fingerprint);
    recent.set(fingerprint, { fingerprint, result, expiresAt: Date.now() + windowSeconds * 1000 });
    prune(recent, 50);
    try {
      await chrome.storage.session.set({ [RECENT_SENDS_KEY]: Array.from(recent.values()) });
    } catch (error) {
      if (result.state === "sending") {
        if (previous) recent.set(fingerprint, previous);
        else recent.delete(fingerprint);
      }
      throw error;
    }
  })();
  writes = task.catch(() => {});
  return task;
}

/** Only explicit duplicate protection retains a short-lived in-memory capture for Send anyway. */
export function holdDuplicate(config, context, options) {
  const token = crypto.randomUUID();
  const timer = setTimeout(() => deleteEntry(captures, token), CAPTURE_LIFETIME);
  captures.set(token, {
    config: structuredClone(config),
    context: structuredClone(context),
    options: structuredClone(options),
    expiresAt: Date.now() + CAPTURE_LIFETIME,
    timer,
  });
  prune(captures, 20);
  return token;
}

export function getDuplicateCapture(token) {
  prune(captures, 20);
  const capture = captures.get(token);
  if (!capture) return null;
  return {
    preview: previewRequest(
      capture.config,
      { ...capture.context, send: { id: "{{send.id}}" } },
      capture.options.resolved,
    ),
  };
}

export function takeDuplicateCapture(token) {
  prune(captures, 20);
  const capture = captures.get(token);
  deleteEntry(captures, token);
  return capture;
}
