import { resolveTemplate } from "../template.js";
import { applyI18n, t } from "../i18n.js";
import { loadStore, setActiveTemplateId } from "../store.js";
import { applyTheme } from "../theme.js";
import { getPageContext } from "../pagecontext.js";
import { LAST_RESULT_KEY, readLastResult, resultMessage } from "../feedback.js";
import { prepareWebhook, previewRequest } from "../webhook.js";

const popupForm = /** @type {HTMLFormElement} */ (document.getElementById("popup-form"));
const noConfigEl = document.getElementById("no-config");
const webhookPanel = document.getElementById("webhook-panel");
const templateSelect = /** @type {HTMLSelectElement} */ (
  document.getElementById("template-select")
);
const methodBadge = document.getElementById("method-badge");
const urlDisplay = document.getElementById("url-display");
const paramsPreview = document.getElementById("params-preview");
const previewDetails = /** @type {HTMLDetailsElement} */ (
  document.getElementById("popup-preview-details")
);
const previewCode = document.getElementById("popup-request-preview");
const sendBtn = /** @type {HTMLButtonElement} */ (document.getElementById("send-btn"));
const sendLabel = document.getElementById("send-label");
const settingsBtn = document.getElementById("settings-btn");
const goSettingsBtn = document.getElementById("go-settings");
const retryLoadBtn = document.getElementById("retry-load");
const toastEl = document.getElementById("toast");
const sendAnywayBtn = /** @type {HTMLButtonElement} */ (document.getElementById("send-anyway"));
const backToCaptureBtn = document.getElementById("back-to-capture");
const container = /** @type {HTMLElement} */ (document.querySelector(".container"));
const validationError = document.getElementById("validation-error");
const validationMessage = document.getElementById("validation-message");
const editTemplateBtn = document.getElementById("edit-template");
const srPolite = document.getElementById("sr-polite");
const srAssertive = document.getElementById("sr-assertive");
const showResult = new URLSearchParams(location.search).get("view") === "last";

let currentTemplate = null;
let pageContext = null;
let currentTab = null;
let toastTimer;
let previewTimer;
let previewDirty = false;
let duplicateToken = null;
let lastRenderedAt = 0;
let sending = false;
let duplicateOpen = false;
let lastValidationText = "";

function announce(message, urgent = false) {
  const region = urgent ? srAssertive : srPolite;
  if (!region) return;
  region.textContent = "";
  if (!message) return;
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

function renderActions() {
  const view = container.dataset.view;
  const repeat = duplicateOpen && view !== "loading" && view !== "error";
  const ready = view === "ready" && !!currentTemplate;
  sendBtn.hidden = !sending && (!ready || repeat || !validationError.hidden);
  sendBtn.disabled = sending;
  sendBtn.setAttribute("aria-busy", String(sending));
  sendLabel.textContent = t(sending ? "sending" : "send");
  goSettingsBtn.hidden = view !== "empty" || repeat || sending;
  retryLoadBtn.hidden = view !== "error";
  editTemplateBtn.hidden = !ready || repeat || sending || validationError.hidden;
  sendAnywayBtn.hidden = !repeat || sending;
  backToCaptureBtn.hidden = !repeat || sending;
  document.getElementById("pending-help").hidden = !sending;
  document.getElementById("duplicate-actions").hidden = !repeat || sending;
  noConfigEl.hidden = !(view === "empty" && !repeat);
  webhookPanel.hidden = !(view === "ready" && !repeat);
  settingsBtn.hidden = view !== "ready";
}

function showView(view) {
  container.dataset.view = view;
  document.getElementById("loading").hidden = view !== "loading";
  document.getElementById("startup-error").hidden = view !== "error";
  renderActions();
}

function showLoadError() {
  currentTemplate = null;
  sendBtn.hidden = true;
  showView("error");
  announce(t("popupLoadErrorTitle"), true);
  retryLoadBtn.focus();
}

function setSending(value) {
  sending = value;
  container.dataset.sending = String(sending);
  templateSelect.disabled = sending;
  for (const field of paramsPreview.querySelectorAll("textarea")) field.disabled = sending;
  if (sending) {
    clearTimeout(toastTimer);
    toastEl.classList.remove("visible");
    document.getElementById("last-result").hidden = true;
    /** @type {HTMLDetailsElement} */ (document.getElementById("result-details")).open = false;
    announce(t("sending"));
  }
  renderActions();
}

function showToast(message, type = "success") {
  document.getElementById("toast-message").textContent = message;
  toastEl.className = `toast ${type} visible`;
  announce(message, type === "error");
  clearTimeout(toastTimer);
  if (type === "success") toastTimer = setTimeout(() => toastEl.classList.remove("visible"), 8000);
}

async function loadDuplicatePreview(token) {
  let capture;
  try {
    capture = await chrome.runtime.sendMessage({ type: "GET_DUPLICATE_CAPTURE", token });
  } catch {
    capture = null;
  }
  if (duplicateToken !== token) return;
  document.getElementById("duplicate-preview").textContent =
    capture?.preview || t("captureExpired");
  sendAnywayBtn.disabled = !capture?.preview;
  if (
    !sendAnywayBtn.disabled &&
    !sendAnywayBtn.hidden &&
    (document.activeElement === document.body || document.activeElement === backToCaptureBtn)
  ) {
    sendAnywayBtn.focus();
  }
}

function renderLastResult(result) {
  if (!result?.id) return;
  const observedAt = result.lastActionAt || result.startedAt;
  if (observedAt < lastRenderedAt) return;
  lastRenderedAt = observedAt;
  const resultEl = document.getElementById("last-result");
  resultEl.hidden = false;
  resultEl.dataset.state = result.state;
  const resultNameEl = document.getElementById("last-result-name");
  resultNameEl.textContent = result.name;
  resultNameEl.title = result.name;
  document.getElementById("last-result-full-name").textContent = result.name;
  const timeEl = /** @type {HTMLTimeElement} */ (document.getElementById("last-result-time"));
  const startedDate = new Date(result.startedAt);
  timeEl.dateTime = startedDate.toISOString();
  timeEl.textContent = startedDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const status = document.getElementById("last-result-status");
  const statusText = resultMessage(result);
  status.textContent = statusText;
  const warning =
    result.state === "unknown" ||
    !!result.duplicateToken ||
    (result.state === "success" && result.status === 202);
  status.className = result.state === "failed" && !warning ? "error" : "";
  resultEl.dataset.tone = warning ? "warning" : result.state;
  announce(statusText, result.state === "failed" || result.state === "unknown");
  const help = document.getElementById("result-help");
  const authorizationFailed = result.state === "failed" && [401, 403].includes(result.status);
  help.hidden = result.state !== "failed" || !!result.error || !!result.duplicateToken;
  help.textContent = t(authorizationFailed ? "popupCheckAuthorization" : "popupCheckReceiver");
  document.getElementById("result-settings").hidden = !authorizationFailed;
  document.getElementById("last-result-id").textContent = result.id;
  document.getElementById("last-response").hidden = !result.receipt;
  document.getElementById("response-note").textContent = result.receipt?.note
    ? t(result.receipt.note)
    : "";
  document.getElementById("response-body").textContent = result.receipt?.text || "";
  document.getElementById("last-result-http").hidden = !result.status;
  document.getElementById("last-result-http").textContent = result.status
    ? `HTTP ${result.status}`
    : "";
  document.getElementById("response-field-note").textContent = result.receipt?.fieldNote
    ? t(result.receipt.fieldNote)
    : "";
  const fields = document.getElementById("response-fields-summary");
  const nodes = [];
  for (const key of ["receiptId", "message"]) {
    if (result.receipt?.[key] === undefined) continue;
    const label = document.createElement("dt");
    label.textContent = t(key === "receiptId" ? "receiptId" : "receiptMessage");
    const value = document.createElement("dd");
    value.textContent = result.receipt[key];
    nodes.push(label, value);
  }
  fields.replaceChildren(...nodes);
  const token = result.duplicateToken || null;
  if (duplicateToken === token) {
    renderActions();
    return;
  }
  duplicateToken = token;
  duplicateOpen = !!token;
  renderActions();
  sendAnywayBtn.disabled = true;
  document.getElementById("duplicate-preview").textContent = "";
  if (duplicateOpen && !backToCaptureBtn.hidden && document.activeElement === document.body) {
    backToCaptureBtn.focus();
  }
  if (token) void loadDuplicatePreview(token);
}

function showSendResult(result) {
  renderLastResult(result);
  if (result?.id) {
    clearTimeout(toastTimer);
    toastEl.classList.remove("visible");
    return;
  }
  if (result?.ok) showToast(resultMessage(result), "success");
  else {
    const msg = result?.state
      ? resultMessage(result)
      : result?.error || t("failedStatus", [String(result?.status || "unknown")]);
    showToast(msg, "error");
  }
}

async function openSettings() {
  try {
    await chrome.runtime.openOptionsPage();
  } catch {
    showToast(t("requestFailed"), "error");
  }
}

async function getPopupPageContext(config) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab || null;
  return getPageContext(tab, config);
}

function renderParams(params, context) {
  const nodes = [];
  let index = 0;

  for (const param of params || []) {
    if (!param.key) continue;
    const inputId = `param-val-${index++}`;

    const item = document.createElement("div");
    item.className = "param-item";

    const keyLabel = document.createElement("label");
    keyLabel.className = "param-key";
    keyLabel.htmlFor = inputId;
    keyLabel.textContent = param.key;

    const resolved = resolveTemplate(param.value, { ...context, send: { id: "{{send.id}}" } });
    const valueInput = document.createElement("textarea");
    valueInput.id = inputId;
    valueInput.rows = 1;
    valueInput.value = resolved;
    valueInput.dataset.originalTemplate = param.value;
    valueInput.dataset.originalValue = resolved;

    item.append(keyLabel, valueInput);
    nodes.push(item);
  }
  paramsPreview.replaceChildren(...nodes);
  document.getElementById("params-section").hidden = nodes.length === 0;
}

function showTemplate(tpl) {
  currentTemplate = { ...tpl, method: tpl.method || "POST" };
  document.getElementById("page-title").textContent = pageContext.page.title || t("currentPage");
  document.getElementById("page-host").textContent = pageContext.page.url;

  const method = tpl.method || "POST";
  methodBadge.textContent = method;
  methodBadge.className = `method-badge ${method.toLowerCase()}`;
  urlDisplay.textContent = tpl.url;
  urlDisplay.title = tpl.url;

  renderParams(tpl.params, pageContext);
  if (!previewDetails.open) previewCode.textContent = "";
  validateAndSyncPreview(previewDetails.open);
}

function getResolvedParams() {
  const items = paramsPreview.querySelectorAll(".param-item");
  const params = [];
  for (const item of items) {
    const key = item.querySelector(".param-key").textContent;
    const input = item.querySelector("textarea");
    if (input.dataset.literal !== "true" && input.value === input.dataset.originalValue) {
      params.push({ key, value: input.dataset.originalTemplate, resolve: true });
    } else params.push({ key, value: input.value });
  }
  return params;
}

function setValidationState(errorText) {
  if (errorText === lastValidationText) return;
  lastValidationText = errorText;
  validationMessage.textContent = errorText;
  validationError.hidden = !errorText;
  if (errorText) announce(`${t("popupReviewTemplate")}: ${errorText}`, true);
}

function renderPreviewNow() {
  if (!currentTemplate || !pageContext) return;
  previewDirty = false;
  try {
    previewCode.textContent = previewRequest(
      { ...currentTemplate, params: getResolvedParams() },
      { ...pageContext, send: { id: "{{send.id}}" } },
      true,
    );
    setValidationState("");
  } catch (error) {
    const message = t(error.message);
    previewCode.textContent = message;
    setValidationState(message);
  }
  renderActions();
}

function validateAndSyncPreview(immediate = false) {
  if (!currentTemplate || !pageContext) return;
  clearTimeout(previewTimer);
  if (immediate || previewDetails.open) {
    if (immediate) {
      renderPreviewNow();
    } else {
      previewDirty = true;
      previewTimer = setTimeout(renderPreviewNow, 120);
    }
    return;
  }
  // Preview is collapsed: validate endpoint/method/headers cheaply without formatting large bodies.
  previewDirty = true;
  try {
    prepareWebhook(
      { ...currentTemplate, params: [] },
      { ...pageContext, send: { id: "{{send.id}}" } },
      true,
    );
    setValidationState("");
  } catch (error) {
    setValidationState(t(error.message));
  }
  renderActions();
}

async function sendWebhook() {
  if (
    container.dataset.view !== "ready" ||
    !currentTemplate ||
    sending ||
    duplicateOpen ||
    !validationError.hidden
  )
    return;

  setSending(true);

  try {
    const resolvedParams = getResolvedParams();
    const config = { ...currentTemplate, params: resolvedParams };

    const result = await chrome.runtime.sendMessage({
      type: "EXECUTE_WEBHOOK",
      resolved: true,
      config,
      context: pageContext,
      tab: currentTab,
    });

    showSendResult(result);
  } catch {
    showToast(t("requestUnconfirmed"), "error");
  } finally {
    setSending(false);
    if (document.activeElement === document.body) {
      if (!sendBtn.hidden) sendBtn.focus();
      else if (!sendAnywayBtn.hidden && !sendAnywayBtn.disabled) sendAnywayBtn.focus();
      else if (!backToCaptureBtn.hidden) backToCaptureBtn.focus();
    }
  }
}

async function init() {
  showView("loading");
  applyI18n();
  document.getElementById("version").textContent = `v${chrome.runtime.getManifest().version}`;

  const store = await loadStore();
  applyTheme(store.theme || "system");
  if (showResult) renderLastResult(await readLastResult());

  if (!store.templates || store.templates.length === 0) {
    showView("empty");
    return;
  }

  // Build template dropdown in a single DOM batch
  const options = store.templates.map((tpl) => {
    const option = document.createElement("option");
    option.value = tpl.id;
    option.textContent = tpl.name || t("defaultTemplateName");
    return option;
  });
  templateSelect.replaceChildren(...options);

  // Select active template
  const activeId = store.activeTemplateId || store.templates[0].id;
  templateSelect.value = activeId;
  const activeTpl = store.templates.find((t) => t.id === activeId) || store.templates[0];

  // Get page context first
  pageContext = await getPopupPageContext(activeTpl);

  // Show the active template
  templateSelect.value = activeTpl.id;
  showView("ready");
  showTemplate(activeTpl);
}

templateSelect.addEventListener("change", async () => {
  showView("loading");
  templateSelect.disabled = true;
  try {
    const store = await loadStore();
    const tpl = store.templates.find((t) => t.id === templateSelect.value);
    if (tpl) {
      await setActiveTemplateId(tpl.id);
      pageContext = await getPageContext(currentTab, tpl);
      showView("ready");
      showTemplate(tpl);
    } else {
      showLoadError();
    }
  } catch {
    showLoadError();
  } finally {
    templateSelect.disabled = false;
    if (container.dataset.view === "ready") templateSelect.focus();
  }
});

previewDetails.addEventListener("toggle", () => {
  if (previewDetails.open && previewDirty) renderPreviewNow();
});

settingsBtn.addEventListener("click", () => void openSettings());
goSettingsBtn.addEventListener("click", () => void openSettings());
editTemplateBtn.addEventListener("click", () => void openSettings());
document.getElementById("result-settings").addEventListener("click", () => void openSettings());
retryLoadBtn.addEventListener("click", () => {
  void (async () => {
    try {
      await init();
    } catch {
      showLoadError();
    }
  })();
});
backToCaptureBtn.addEventListener("click", () => {
  duplicateOpen = false;
  renderActions();
  if (!sendBtn.hidden) sendBtn.focus();
  else templateSelect.focus();
});
popupForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void sendWebhook();
});
sendAnywayBtn.addEventListener("click", async () => {
  if (!duplicateToken || sendAnywayBtn.disabled || sending) return;
  sendAnywayBtn.disabled = true;
  setSending(true);
  try {
    showSendResult(
      await chrome.runtime.sendMessage({ type: "SEND_ANYWAY", token: duplicateToken }),
    );
  } catch {
    showToast(t("requestUnconfirmed"), "error");
  } finally {
    setSending(false);
    if (document.activeElement === document.body && !sendBtn.hidden) sendBtn.focus();
  }
});
paramsPreview.addEventListener("input", (event) => {
  /** @type {HTMLElement} */ (event.target).dataset.literal = "true";
  validateAndSyncPreview(false);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.hooky?.newValue) {
    const store = /** @type {import("../store.js").HookyStore} */ (changes.hooky.newValue);
    if (store.theme !== undefined) applyTheme(store.theme || "system");
  }
  if (showResult && area === "session" && changes[LAST_RESULT_KEY]?.newValue)
    renderLastResult(changes[LAST_RESULT_KEY].newValue);
});

void (async () => {
  try {
    await init();
  } catch {
    showLoadError();
  }
})();
