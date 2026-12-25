import { applyI18n, t } from "../i18n.js";
import {
  loadStore,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  setTheme,
  setNotificationMode,
  migrateFromLegacy,
  addQuickSendRule,
  updateQuickSendRule,
  deleteQuickSendRule,
  reorderQuickSendRules,
} from "../store.js";
import { applyTheme } from "../theme.js";
import { matchRule } from "../rules.js";
import { buildHeaders, isInsecureHttpUrl, prepareWebhook, previewRequest } from "../webhook.js";
import { validateResponseConfig } from "../response.js";

// ─── DOM refs ───

const templateListEl = document.getElementById("template-list");
const themeSelect = /** @type {HTMLSelectElement} */ (document.getElementById("theme-select"));
const notificationSelect = /** @type {HTMLSelectElement} */ (
  document.getElementById("notification-mode")
);

const editorTitle = document.getElementById("editor-title");
const editorEmpty = document.getElementById("editor-empty");
const editorForm = /** @type {HTMLFormElement} */ (document.getElementById("editor-form"));
const ruleEditorForm = document.getElementById("rule-editor-form");
const ruleForm = /** @type {HTMLFormElement} */ (document.getElementById("rule-form"));
const ruleTestForm = /** @type {HTMLFormElement} */ (document.getElementById("rule-test-form"));
const rulesManager = document.getElementById("rules-manager");
const settingsFormEl = document.getElementById("settings-form");
const editorActions = document.getElementById("editor-actions");
const nameInput = /** @type {HTMLInputElement} */ (document.getElementById("template-name"));
const urlInput = /** @type {HTMLInputElement} */ (document.getElementById("webhook-url"));
const methodSelect = /** @type {HTMLSelectElement} */ (document.getElementById("http-method"));
const paramsList = document.getElementById("params-list");
const addParamBtn = document.getElementById("add-param");
const headersList = document.getElementById("headers-list");
const addHeaderBtn = document.getElementById("add-header");
const showHeaderValues = /** @type {HTMLInputElement} */ (
  document.getElementById("show-header-values")
);
const advancedDetails = /** @type {HTMLDetailsElement} */ (
  document.getElementById("template-advanced")
);
const httpHeadersWarning = document.getElementById("http-headers-warning");
const saveBtn = /** @type {HTMLButtonElement} */ (document.getElementById("save"));
const statusEl = document.getElementById("status");
const statusNotice = document.getElementById("settings-feedback");
const deleteBtn = /** @type {HTMLButtonElement} */ (document.getElementById("delete-template"));
const confirmDialog = /** @type {HTMLDialogElement} */ (document.getElementById("confirm-dialog"));
const confirmMessage = document.getElementById("confirm-dialog-message");
const srPolite = document.getElementById("sr-polite");
const srAssertive = document.getElementById("sr-assertive");

// Sidebar lists
const rulesListEl = document.getElementById("rules-list");
const settingsListEl = document.getElementById("settings-list");
const noRulesEl = document.getElementById("no-rules");

// Rule editor fields
const ruleFieldSelect = /** @type {HTMLSelectElement} */ (document.getElementById("rule-field"));
const ruleOperatorSelect = /** @type {HTMLSelectElement} */ (
  document.getElementById("rule-operator")
);
const ruleValueInput = /** @type {HTMLInputElement} */ (document.getElementById("rule-value"));
const ruleTemplateSelect = /** @type {HTMLSelectElement} */ (
  document.getElementById("rule-template")
);
const ruleEnabledToggle = /** @type {HTMLInputElement} */ (document.getElementById("rule-enabled"));

let currentTemplateId = null;
let currentRuleId = null;
let currentSettingsItem = null;
let editorMode = null; // "template" | "rule" | "rules-list" | "settings" | null
/** @type {HTMLInputElement | HTMLTextAreaElement | null} */
let lastValueInput = null;
let statusTimer;
let previewTimer;
let statusExpired = false;
let notificationMode = "off";
let notificationCheck = 0;

// ─── Helpers ───

function cloneIcon(name) {
  const tpl = /** @type {HTMLTemplateElement | null} */ (
    document.getElementById(`tpl-icon-${name}`)
  );
  return /** @type {Element} */ (tpl.content.firstElementChild.cloneNode(true));
}

function announce(message, urgent = false) {
  const region = urgent ? srAssertive : srPolite;
  if (!region) return;
  region.textContent = "";
  if (!message) return;
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

function runSafe(fn) {
  void (async () => {
    try {
      await fn();
    } catch (error) {
      showStatus(error?.message ? t(error.message) : t("requestFailed"), true);
    }
  })();
}

function setDocumentSectionTitle(title) {
  editorTitle.textContent = title;
  document.title = `${title} — ${t("extName")}`;
}

function setFieldError(inputEl, errorElId, message) {
  const errorEl = document.getElementById(errorElId);
  if (inputEl) {
    if (message) inputEl.setAttribute("aria-invalid", "true");
    else inputEl.removeAttribute("aria-invalid");
  }
  if (errorEl) {
    errorEl.textContent = message || "";
    errorEl.hidden = !message;
  }
}

const FIELD_ERROR_MAP = {
  "webhook-url": "webhook-url-error",
  "duplicate-window": "duplicate-window-error",
  "response-message-path": "response-error",
  "response-id-path": "response-error",
  "response-success-path": "response-error",
  "response-success-value": "response-error",
  "rule-value": "rule-value-error",
};

const RESPONSE_FIELD_TO_ID = {
  messagePath: "response-message-path",
  receiptPath: "response-id-path",
  successPath: "response-success-path",
  successValue: "response-success-value",
};

function clearFieldErrorForTarget(target) {
  if (!target) return;
  target.removeAttribute("aria-invalid");
  const errorId =
    FIELD_ERROR_MAP[target.id] || (target.closest?.("#headers-list") ? "headers-error" : null);
  if (!errorId) return;
  if (errorId === "headers-error") {
    for (const el of headersList.querySelectorAll("[aria-invalid]")) {
      el.removeAttribute("aria-invalid");
    }
  }
  const errorEl = document.getElementById(errorId);
  if (errorEl) {
    errorEl.textContent = "";
    errorEl.hidden = true;
  }
}

function clearValidationErrors() {
  for (const id of Object.keys(FIELD_ERROR_MAP)) {
    document.getElementById(id)?.removeAttribute("aria-invalid");
  }
  for (const el of headersList.querySelectorAll("[aria-invalid]")) {
    el.removeAttribute("aria-invalid");
  }
  for (const errorId of [
    "webhook-url-error",
    "headers-error",
    "response-error",
    "duplicate-window-error",
    "rule-value-error",
  ]) {
    const el = document.getElementById(errorId);
    if (el) {
      el.textContent = "";
      el.hidden = true;
    }
  }
}

function updateInsecureHeadersWarning() {
  const hasCustomHeaders = getParams(headersList, "header").some((row) => row.key || row.value);
  const shouldWarn = hasCustomHeaders && isInsecureHttpUrl(urlInput.value.trim());
  const wasHidden = httpHeadersWarning.hidden;
  httpHeadersWarning.hidden = !shouldWarn;
  if (shouldWarn && wasHidden) announce(t("insecureHttpHeadersWarning"));
}

// ─── Sidebar navigation ───

function initSidebar() {
  const navBtns = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll(".sidebar-nav-btn")
  );
  for (const btn of navBtns) {
    btn.addEventListener("click", () => {
      const panelId = btn.dataset.panel;
      const panel = document.getElementById(panelId);
      if (!panel || panel.classList.contains("active")) return;

      openPanel(panelId);

      if (panelId === "panel-webhooks") {
        runSafe(navigateToWebhooks);
      } else if (panelId === "panel-rules") {
        runSafe(navigateToRules);
      } else if (panelId === "panel-settings") {
        runSafe(navigateToSettings);
      }
    });
  }

  for (const btn of /** @type {NodeListOf<HTMLButtonElement>} */ (
    settingsListEl.querySelectorAll("button[data-settings]")
  )) {
    btn.addEventListener("click", () => {
      selectSettingsItem(btn.dataset.settings);
    });
  }
}

async function navigateToWebhooks() {
  const store = await loadStore();
  if (currentTemplateId && store.templates.find((tpl) => tpl.id === currentTemplateId)) {
    await selectTemplate(currentTemplateId);
  } else if (store.templates.length > 0) {
    await selectTemplate(store.templates[0].id);
  } else {
    showEditorEmpty();
  }
}

async function navigateToRules() {
  const store = await loadStore();
  renderRulesList(store.quickSendRules);
  showRulesManager(store);
}

async function navigateToSettings() {
  const store = await loadStore();
  currentSettingsItem = currentSettingsItem || "theme";
  selectSettingsItem(currentSettingsItem);
  showSettings(store);
}

// ─── Param row helpers ───

function removeButtonLabel(kind, key) {
  const base = t(kind === "header" ? "removeHeader" : "removeParam");
  const trimmed = key.trim();
  return trimmed ? `${base}: ${trimmed}` : base;
}

function createParamRow(key = "", value = "", kind = "param") {
  const row = document.createElement("div");
  row.className = "param-row";

  const isHeader = kind === "header";
  const keyLabel = t(isHeader ? "headerKeyPlaceholder" : "paramKeyPlaceholder");
  const valueLabel = t(isHeader ? "headerValuePlaceholder" : "paramValuePlaceholder");

  const keyInput = document.createElement("input");
  keyInput.type = "text";
  keyInput.placeholder = keyLabel;
  keyInput.value = key;
  keyInput.className = `${kind}-key`;
  keyInput.spellcheck = false;
  keyInput.autocapitalize = "none";
  keyInput.setAttribute("autocorrect", "off");
  keyInput.setAttribute("aria-label", keyLabel);
  if (isHeader) keyInput.setAttribute("aria-describedby", "headers-error");

  const valueInput = document.createElement(isHeader ? "input" : "textarea");
  if (isHeader) {
    /** @type {HTMLInputElement} */ (valueInput).type = showHeaderValues.checked
      ? "text"
      : "password";
    /** @type {HTMLInputElement} */ (valueInput).autocomplete = "off";
    valueInput.spellcheck = false;
    valueInput.autocapitalize = "none";
    valueInput.setAttribute("autocorrect", "off");
    valueInput.setAttribute("aria-describedby", "headers-error");
  } else {
    /** @type {HTMLTextAreaElement} */ (valueInput).rows = 1;
  }
  valueInput.placeholder = valueLabel;
  valueInput.value = value;
  valueInput.className = `${kind}-value`;
  valueInput.setAttribute("aria-label", valueLabel);
  valueInput.addEventListener("focus", () => {
    lastValueInput = valueInput;
  });

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "btn-remove";
  removeBtn.appendChild(cloneIcon("x"));
  removeBtn.setAttribute("aria-label", removeButtonLabel(kind, key));

  keyInput.addEventListener("input", () => {
    removeBtn.setAttribute("aria-label", removeButtonLabel(kind, keyInput.value));
  });

  removeBtn.addEventListener("click", () => {
    clearStatus();
    const list = row.parentElement;
    const sibling = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    if (sibling) {
      /** @type {HTMLElement | null} */ (
        sibling.querySelector(".btn-remove") || sibling.querySelector("input")
      )?.focus();
    } else {
      (kind === "header" ? addHeaderBtn : addParamBtn).focus();
    }
    if (list === headersList) updateInsecureHeadersWarning();
    updatePreview();
  });

  row.append(keyInput, valueInput, removeBtn);
  return row;
}

function getParams(list = paramsList, kind = "param") {
  const rows = list.querySelectorAll(".param-row");
  const params = [];
  for (const row of rows) {
    const key = /** @type {HTMLInputElement} */ (row.querySelector(`.${kind}-key`)).value.trim();
    const value = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (
      row.querySelector(`.${kind}-value`)
    ).value;
    params.push({ key, value });
  }
  return params;
}

// ─── Save feedback (native popover="manual" + persistent live announcer) ───

function hideFeedbackPopover() {
  statusNotice.classList.remove("visible");
  if (typeof statusNotice.hidePopover === "function") {
    try {
      if (statusNotice.matches(":popover-open")) statusNotice.hidePopover();
    } catch {
      /* Ignore popover teardown errors. */
    }
  }
}

function showFeedbackPopover() {
  statusNotice.classList.add("visible");
  if (typeof statusNotice.showPopover === "function") {
    try {
      if (!statusNotice.matches(":popover-open")) statusNotice.showPopover();
    } catch {
      /* Fallback to CSS .visible class when Popover API is unavailable. */
    }
  }
}

function clearStatus() {
  clearTimeout(statusTimer);
  statusExpired = false;
  statusEl.classList.remove("visible");
  hideFeedbackPopover();
}

function dismissExpiredStatus() {
  if (statusExpired && !statusNotice.matches(":hover, :focus-within")) clearStatus();
}

function showStatus(message, error = false, { announce: shouldAnnounce = true } = {}) {
  clearStatus();
  statusNotice.classList.toggle("error", error);
  statusEl.textContent = message;
  statusEl.classList.toggle("error", error);
  statusEl.classList.add("visible");
  showFeedbackPopover();
  if (shouldAnnounce) announce(message, error);
  if (!error) {
    statusTimer = setTimeout(() => {
      statusExpired = true;
      dismissExpiredStatus();
    }, 8000);
  }
}

function getResponseConfig() {
  const response = {
    enabled: /** @type {HTMLInputElement} */ (document.getElementById("read-response")).checked,
  };
  for (const [key, id] of [
    ["messagePath", "response-message-path"],
    ["receiptPath", "response-id-path"],
    ["successPath", "response-success-path"],
  ]) {
    const value = /** @type {HTMLInputElement} */ (document.getElementById(id)).value.trim();
    if (value) response[key] = value;
  }
  if (response.successPath)
    response.successValue = /** @type {HTMLInputElement} */ (
      document.getElementById("response-success-value")
    ).value;
  return response;
}

function updatePreview() {
  clearTimeout(previewTimer);
  updateInsecureHeadersWarning();
  const params = getParams();
  const context = {
    page: {
      url: "{{page.url}}",
      title: "{{page.title}}",
      selection: "{{page.selection}}",
      text: "{{page.text}}",
      meta: {
        description: "{{page.meta.description}}",
        "og:title": "{{page.meta.og:title}}",
        "og:description": "{{page.meta.og:description}}",
        "og:image": "{{page.meta.og:image}}",
      },
    },
    send: { id: "{{send.id}}" },
  };
  const method = methodSelect.value;
  const url = urlInput.value.trim() || "https://example.com/webhook";
  try {
    document.getElementById("request-preview").textContent = previewRequest(
      {
        method,
        url,
        params,
        headers: getParams(headersList, "header"),
        response: getResponseConfig(),
      },
      context,
    );
  } catch (error) {
    document.getElementById("request-preview").textContent = t(error.message);
  }
}

// ─── Editor state ───

function showEditorEmpty() {
  clearValidationErrors();
  editorMode = null;
  currentTemplateId = null;
  currentRuleId = null;
  currentSettingsItem = null;
  editorEmpty.hidden = false;
  editorForm.hidden = true;
  ruleEditorForm.hidden = true;
  rulesManager.hidden = true;
  settingsFormEl.hidden = true;
  editorActions.hidden = true;
  setDocumentSectionTitle(t("webhookDetail"));
}

function showTemplateEditor() {
  clearValidationErrors();
  editorMode = "template";
  currentRuleId = null;
  currentSettingsItem = null;
  editorEmpty.hidden = true;
  editorForm.hidden = false;
  ruleEditorForm.hidden = true;
  rulesManager.hidden = true;
  settingsFormEl.hidden = true;
  editorActions.hidden = false;
  saveBtn.setAttribute("form", "editor-form");
  setDocumentSectionTitle(t("webhookDetail"));
}

function showRuleEditor() {
  clearStatus();
  clearValidationErrors();
  editorMode = "rule";
  currentTemplateId = null;
  currentSettingsItem = null;
  editorEmpty.hidden = true;
  editorForm.hidden = true;
  ruleEditorForm.hidden = false;
  rulesManager.hidden = true;
  settingsFormEl.hidden = true;
  editorActions.hidden = false;
  saveBtn.setAttribute("form", "rule-form");
  setDocumentSectionTitle(t("ruleDetail"));
}

function showRulesManager(store) {
  clearValidationErrors();
  editorMode = "rules-list";
  currentTemplateId = null;
  currentRuleId = null;
  currentSettingsItem = null;
  editorEmpty.hidden = true;
  editorForm.hidden = true;
  ruleEditorForm.hidden = true;
  rulesManager.hidden = false;
  settingsFormEl.hidden = true;
  editorActions.hidden = true;
  setDocumentSectionTitle(t("quickSendRules"));

  const rules = store.quickSendRules || [];
  noRulesEl.hidden = rules.length > 0;
}

function showSettings(store) {
  clearValidationErrors();
  editorMode = "settings";
  currentTemplateId = null;
  currentRuleId = null;
  editorEmpty.hidden = true;
  editorForm.hidden = true;
  ruleEditorForm.hidden = true;
  rulesManager.hidden = true;
  settingsFormEl.hidden = false;
  editorActions.hidden = true;
  setDocumentSectionTitle(t("settingsDetail"));

  const theme = store.theme || "system";
  themeSelect.value = theme;
  applyTheme(theme);
  notificationMode = store.notificationMode || "off";
  notificationSelect.value = notificationMode;
  void refreshNotificationPermission();
}

async function refreshNotificationPermission() {
  const check = ++notificationCheck;
  const panel = document.getElementById("notification-permission");
  if (notificationMode === "off") {
    panel.hidden = true;
    return;
  }
  let granted = false;
  try {
    granted = await chrome.permissions.contains({ permissions: ["notifications"] });
  } catch {
    /* Keep the saved preference and offer an explicit permission request. */
  }
  if (check === notificationCheck) panel.hidden = granted;
}

// ─── Settings items ───

function selectSettingsItem(itemKey) {
  currentSettingsItem = itemKey;
  for (const btn of /** @type {NodeListOf<HTMLButtonElement>} */ (
    settingsListEl.querySelectorAll("button[data-settings]")
  )) {
    const active = btn.dataset.settings === itemKey;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "true");
    else btn.removeAttribute("aria-current");
  }
}

// ─── Template list ───

function renderTemplateList(templates, activeId) {
  const nodes = [];

  const newLi = document.createElement("li");
  newLi.className = "new-item";

  const newBtn = document.createElement("button");
  newBtn.type = "button";
  newBtn.id = "new-template";
  newBtn.className = "sidebar-item";

  const newIcon = document.createElement("span");
  newIcon.className = "new-icon";
  newIcon.appendChild(cloneIcon("plus"));

  const newLabel = document.createElement("span");
  newLabel.textContent = t("newWebhook");

  newBtn.append(newIcon, newLabel);
  newBtn.addEventListener("click", () => runSafe(handleNewTemplate));
  newLi.appendChild(newBtn);
  nodes.push(newLi);

  for (const tpl of templates) {
    const li = document.createElement("li");
    li.dataset.id = tpl.id;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sidebar-item";
    btn.dataset.id = tpl.id;
    const displayName = tpl.name || t("defaultTemplateName");
    btn.title = displayName;
    const isActive = editorMode === "template" && tpl.id === activeId;
    if (isActive) {
      btn.classList.add("active");
      btn.setAttribute("aria-current", "true");
    }

    const nameSpan = document.createElement("span");
    nameSpan.className = "template-name";
    nameSpan.textContent = displayName;

    btn.append(cloneIcon("link"), nameSpan);
    btn.addEventListener("click", () => runSafe(() => selectTemplate(tpl.id)));
    li.appendChild(btn);
    nodes.push(li);
  }
  templateListEl.replaceChildren(...nodes);
}

async function handleNewTemplate() {
  const tpl = await createTemplate(t("defaultTemplateName"));
  currentTemplateId = tpl.id;
  editorMode = "template";
  openPanel("panel-webhooks");
  await renderAll();
  nameInput.focus();
}

async function selectTemplate(id) {
  currentTemplateId = id;
  const store = await loadStore();
  const tpl = store.templates.find((item) => item.id === id);
  if (!tpl) return;

  openPanel("panel-webhooks");
  showTemplateEditor();

  for (const btn of /** @type {NodeListOf<HTMLButtonElement>} */ (
    templateListEl.querySelectorAll("button[data-id]")
  )) {
    const active = btn.dataset.id === id;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "true");
    else btn.removeAttribute("aria-current");
  }

  for (const btn of rulesListEl.querySelectorAll("button[data-id]")) {
    btn.classList.remove("active");
    btn.removeAttribute("aria-current");
  }

  nameInput.value = tpl.name || "";
  urlInput.value = tpl.url || "";
  methodSelect.value = tpl.method || "POST";

  paramsList.replaceChildren(
    ...(tpl.params || []).map(({ key, value }) => createParamRow(key, value)),
  );
  showHeaderValues.checked = false;
  headersList.replaceChildren(
    ...(tpl.headers || []).map(({ key, value }) => createParamRow(key, value, "header")),
  );
  advancedDetails.open = false;
  const readResponseEl = /** @type {HTMLInputElement} */ (document.getElementById("read-response"));
  readResponseEl.checked = tpl.response?.enabled === true;
  /** @type {HTMLFieldSetElement} */ (document.getElementById("response-fields")).disabled =
    !readResponseEl.checked;
  /** @type {HTMLInputElement} */ (document.getElementById("response-message-path")).value =
    tpl.response?.messagePath || "";
  /** @type {HTMLInputElement} */ (document.getElementById("response-id-path")).value =
    tpl.response?.receiptPath || "";
  /** @type {HTMLInputElement} */ (document.getElementById("response-success-path")).value =
    tpl.response?.successPath || "";
  /** @type {HTMLInputElement} */ (document.getElementById("response-success-value")).value =
    tpl.response?.successValue ?? "true";
  const duplicateProtectionEl = /** @type {HTMLInputElement} */ (
    document.getElementById("duplicate-protection")
  );
  duplicateProtectionEl.checked = tpl.duplicateWindow > 0;
  const duplicateWindowEl = /** @type {HTMLInputElement} */ (
    document.getElementById("duplicate-window")
  );
  duplicateWindowEl.value = String(tpl.duplicateWindow || 10);
  duplicateWindowEl.disabled = !duplicateProtectionEl.checked;
  lastValueInput = null;
  updatePreview();
}

// ─── Rules list (sidebar) ───

function renderRulesList(rules) {
  const nodes = [];

  const newLi = document.createElement("li");
  newLi.className = "new-item";

  const newBtn = document.createElement("button");
  newBtn.type = "button";
  newBtn.id = "add-rule";
  newBtn.className = "sidebar-item";

  const newIcon = document.createElement("span");
  newIcon.className = "new-icon";
  newIcon.appendChild(cloneIcon("plus"));

  const newLabel = document.createElement("span");
  newLabel.textContent = t("addRule");

  newBtn.append(newIcon, newLabel);
  newBtn.addEventListener("click", () => runSafe(handleNewRule));
  newLi.appendChild(newBtn);
  nodes.push(newLi);

  for (const rule of rules) {
    const li = document.createElement("li");
    li.dataset.id = rule.id;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sidebar-item";
    btn.dataset.id = rule.id;
    const isActive = editorMode === "rule" && rule.id === currentRuleId;
    if (isActive) {
      btn.classList.add("active");
      btn.setAttribute("aria-current", "true");
    }
    if (!rule.enabled) btn.classList.add("disabled");

    const summary = document.createElement("span");
    summary.className = "rule-summary";

    const fieldLabel = rule.field === "url" ? t("ruleFieldUrl") : t("ruleFieldTitle");
    const opLabel = getOperatorLabel(rule.operator);
    const valLabel = rule.value || "...";

    const fieldSpan = document.createElement("span");
    fieldSpan.className = "rule-field";
    fieldSpan.textContent = fieldLabel;

    const opSpan = document.createElement("span");
    opSpan.className = "rule-operator";
    opSpan.textContent = ` ${opLabel} `;

    const valSpan = document.createElement("span");
    valSpan.className = "rule-value";
    valSpan.textContent = valLabel;

    summary.append(fieldSpan, opSpan, valSpan);
    btn.title = `${fieldLabel} ${opLabel} ${valLabel}${rule.enabled ? "" : ` (${t("ruleDisabled")})`}`;

    btn.append(cloneIcon("zap"), summary);
    if (!rule.enabled) {
      const badge = document.createElement("span");
      badge.className = "rule-status-pill";
      badge.textContent = t("ruleDisabled");
      btn.appendChild(badge);
    }
    btn.addEventListener("click", () => runSafe(() => selectRule(rule.id)));

    li.appendChild(btn);
    nodes.push(li);
  }
  rulesListEl.replaceChildren(...nodes);
}

async function handleNewRule() {
  const store = await loadStore();
  if (store.templates.length === 0) {
    noRulesEl.textContent = t("createTemplateFirst");
    noRulesEl.classList.remove("hidden");
    announce(t("createTemplateFirst"), true);
    return;
  }
  const rule = await addQuickSendRule({
    field: "url",
    operator: "contains",
    value: "",
    templateId: store.templates[0].id,
  });
  currentRuleId = rule.id;
  editorMode = "rule";
  openPanel("panel-rules");
  await renderAll();
  ruleValueInput.focus();
}

function getOperatorLabel(op) {
  const labels = {
    contains: t("ruleOperatorContains"),
    equals: t("ruleOperatorEquals"),
    startsWith: t("ruleOperatorStartsWith"),
    endsWith: t("ruleOperatorEndsWith"),
    matches: t("ruleOperatorMatches"),
  };
  return labels[op] || op;
}

async function selectRule(id) {
  currentRuleId = id;
  const store = await loadStore();
  const rule = store.quickSendRules.find((item) => item.id === id);
  if (!rule) return;

  showRuleEditor();

  for (const btn of /** @type {NodeListOf<HTMLButtonElement>} */ (
    rulesListEl.querySelectorAll("button[data-id]")
  )) {
    const active = btn.dataset.id === id;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "true");
    else btn.removeAttribute("aria-current");
  }

  for (const btn of templateListEl.querySelectorAll("button[data-id]")) {
    btn.classList.remove("active");
    btn.removeAttribute("aria-current");
  }

  ruleFieldSelect.value = rule.field;
  ruleOperatorSelect.value = rule.operator;
  ruleValueInput.value = rule.value || "";
  ruleEnabledToggle.checked = rule.enabled;

  populateRuleTemplateSelect(store.templates, rule.templateId);
  /** @type {HTMLButtonElement} */ (document.getElementById("rule-up")).disabled =
    store.quickSendRules[0].id === id;
  /** @type {HTMLButtonElement} */ (document.getElementById("rule-down")).disabled =
    store.quickSendRules.at(-1).id === id;
  document.getElementById("rule-test-result").textContent = "";
}

function populateRuleTemplateSelect(templates, selectedId) {
  const options = templates.map((tpl) => {
    const option = document.createElement("option");
    option.value = tpl.id;
    option.textContent = tpl.name || t("defaultTemplateName");
    if (tpl.id === selectedId) option.selected = true;
    return option;
  });
  ruleTemplateSelect.replaceChildren(...options);
}

// ─── Save ───

function findFailingHeaderInput(rows) {
  const rowEls = [...headersList.querySelectorAll(".param-row")];
  const seen = new Set();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowEl = rowEls[i];
    if (!rowEl) continue;
    const keyInput = /** @type {HTMLInputElement | null} */ (rowEl.querySelector(".header-key"));
    const valueInput = /** @type {HTMLInputElement | null} */ (
      rowEl.querySelector(".header-value")
    );
    if (!row.key && !row.value) continue;
    const lower = row.key.toLowerCase();
    if (row.key && seen.has(lower)) return keyInput;
    try {
      buildHeaders([row], { send: { id: "{{send.id}}" } });
    } catch {
      return row.key && /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(row.key)
        ? valueInput || keyInput
        : keyInput;
    }
    if (row.key) seen.add(lower);
  }
  return /** @type {HTMLInputElement | null} */ (
    headersList.querySelector(".header-key, .header-value")
  );
}

async function saveCurrentTemplate() {
  if (!currentTemplateId) return;
  clearValidationErrors();

  const url = urlInput.value.trim();
  try {
    prepareWebhook({ url, method: methodSelect.value, params: [] }, {});
  } catch (error) {
    const message = t(error.message || "invalidEndpoint");
    setFieldError(urlInput, "webhook-url-error", message);
    urlInput.focus();
    showStatus(message, true, { announce: false });
    return;
  }

  const duplicateProtectionEl = /** @type {HTMLInputElement} */ (
    document.getElementById("duplicate-protection")
  );
  const duplicateWindowEl = /** @type {HTMLInputElement} */ (
    document.getElementById("duplicate-window")
  );
  if (duplicateProtectionEl.checked && !duplicateWindowEl.checkValidity()) {
    advancedDetails.open = true;
    const message = duplicateWindowEl.validationMessage || t("requestFailed");
    setFieldError(duplicateWindowEl, "duplicate-window-error", message);
    duplicateWindowEl.focus();
    duplicateWindowEl.reportValidity();
    showStatus(message, true, { announce: false });
    return;
  }

  const changes = {
    name: nameInput.value.trim() || t("defaultTemplateName"),
    url,
    method: methodSelect.value,
    params: getParams(),
    headers: getParams(headersList, "header"),
    response: getResponseConfig(),
    duplicateWindow: duplicateProtectionEl.checked ? Number(duplicateWindowEl.value) : 0,
  };

  try {
    buildHeaders(changes.headers, { send: { id: "{{send.id}}" } });
  } catch (error) {
    advancedDetails.open = true;
    const message = t(error.message || "invalidHeader");
    const targetHeaderInput = findFailingHeaderInput(changes.headers);
    setFieldError(targetHeaderInput, "headers-error", message);
    targetHeaderInput?.focus();
    showStatus(message, true, { announce: false });
    return;
  }

  try {
    validateResponseConfig(changes.response);
  } catch (error) {
    advancedDetails.open = true;
    const message = t(error.message || "invalidResponsePath");
    const targetId =
      RESPONSE_FIELD_TO_ID[error.field] ||
      (error.message === "invalidSuccessValue"
        ? "response-success-value"
        : "response-message-path");
    const targetInput = document.getElementById(targetId);
    setFieldError(targetInput, "response-error", message);
    targetInput?.focus();
    showStatus(message, true, { announce: false });
    return;
  }

  await updateTemplate(currentTemplateId, changes);

  const btn = /** @type {HTMLButtonElement | null} */ (
    templateListEl.querySelector(`button[data-id="${currentTemplateId}"]`)
  );
  if (btn) {
    btn.title = changes.name;
    const nameSpan = btn.querySelector(".template-name");
    if (nameSpan) nameSpan.textContent = changes.name;
  }

  showStatus(t("saved"));
}

async function saveCurrentRule() {
  if (!currentRuleId) return;
  clearValidationErrors();

  if (ruleOperatorSelect.value === "matches") {
    try {
      new RegExp(ruleValueInput.value, "i");
    } catch {
      const message = t("invalidRegex");
      setFieldError(ruleValueInput, "rule-value-error", message);
      ruleValueInput.focus();
      showStatus(message, true, { announce: false });
      return;
    }
  }

  const changes = {
    field: ruleFieldSelect.value,
    operator: ruleOperatorSelect.value,
    value: ruleValueInput.value.trim(),
    templateId: ruleTemplateSelect.value,
    enabled: ruleEnabledToggle.checked,
  };

  await updateQuickSendRule(currentRuleId, changes);

  const store = await loadStore();
  renderRulesList(store.quickSendRules);
  noRulesEl.hidden = (store.quickSendRules || []).length > 0;

  showStatus(t("saved"));
}

async function handleSave() {
  const triggerEl = document.activeElement;
  clearStatus();
  saveBtn.disabled = true;
  saveBtn.setAttribute("aria-busy", "true");
  try {
    if (editorMode === "template") await saveCurrentTemplate();
    else if (editorMode === "rule") await saveCurrentRule();
  } catch (error) {
    showStatus(error.message ? t(error.message) : t("requestFailed"), true);
  } finally {
    saveBtn.disabled = false;
    saveBtn.removeAttribute("aria-busy");
    if (document.activeElement === document.body && triggerEl === saveBtn) {
      saveBtn.focus();
    }
  }
}

// ─── Delete (native Basalt <dialog>) ───

function confirmDelete(name) {
  confirmMessage.textContent = t("deleteConfirm", [name]);
  confirmDialog.returnValue = "";
  return new Promise((resolve) => {
    const onClose = () => {
      const confirmed = confirmDialog.returnValue === "confirm";
      confirmDialog.returnValue = "";
      resolve(confirmed);
    };
    confirmDialog.addEventListener("close", onClose, { once: true });
    confirmDialog.showModal();
  });
}

async function deleteCurrentTemplate() {
  if (!currentTemplateId) return;

  const store = await loadStore();
  const tpl = store.templates.find((item) => item.id === currentTemplateId);
  const name = tpl?.name || t("defaultTemplateName");

  if (!(await confirmDelete(name))) {
    deleteBtn.focus();
    return;
  }

  await deleteTemplate(currentTemplateId);
  currentTemplateId = null;
  editorMode = null;
  await renderAll();
  if (!editorEmpty.hidden) {
    document.getElementById("empty-new-template").focus();
  } else {
    /** @type {HTMLElement | null} */ (
      templateListEl.querySelector("button[aria-current='true']")
    )?.focus();
  }
}

async function deleteCurrentRule() {
  if (!currentRuleId) return;

  await deleteQuickSendRule(currentRuleId);
  currentRuleId = null;
  editorMode = "rules-list";
  await renderAll();
  document.getElementById("empty-add-rule").focus();
}

async function handleDelete() {
  if (editorMode === "template") {
    await deleteCurrentTemplate();
  } else if (editorMode === "rule") {
    await deleteCurrentRule();
  }
}

// ─── Panel helpers ───

function openPanel(panelId) {
  clearStatus();
  const panels = document.querySelectorAll(".sidebar-panel");
  for (const p of panels) {
    const active = p.id === panelId;
    p.classList.toggle("active", active);
    const navBtn = p.querySelector(".sidebar-nav-btn");
    navBtn.setAttribute("aria-expanded", String(active));
    if (active) navBtn.setAttribute("aria-disabled", "true");
    else navBtn.removeAttribute("aria-disabled");
    /** @type {HTMLElement} */ (p.querySelector(".sidebar-panel-content")).inert = !active;
  }
}

// ─── Init ───

async function renderAll() {
  const store = await loadStore();
  applyTheme(store.theme);
  renderTemplateList(store.templates, currentTemplateId);

  if (editorMode === "template") {
    if (currentTemplateId && store.templates.find((tpl) => tpl.id === currentTemplateId)) {
      await selectTemplate(currentTemplateId);
    } else if (store.templates.length > 0) {
      await selectTemplate(store.templates[0].id);
    } else {
      showEditorEmpty();
    }
  } else if (editorMode === "rule") {
    renderRulesList(store.quickSendRules);
    if (currentRuleId && store.quickSendRules.find((rule) => rule.id === currentRuleId)) {
      await selectRule(currentRuleId);
    } else if (store.quickSendRules.length > 0) {
      await selectRule(store.quickSendRules[0].id);
    } else {
      showRulesManager(store);
    }
  } else if (editorMode === "rules-list") {
    renderRulesList(store.quickSendRules);
    showRulesManager(store);
  } else if (editorMode === "settings") {
    showSettings(store);
  } else {
    if (store.templates.length > 0) {
      await selectTemplate(store.templates[0].id);
    } else {
      showEditorEmpty();
    }
  }
}

// ─── Events ───

addParamBtn.addEventListener("click", () => {
  clearStatus();
  const row = createParamRow();
  paramsList.appendChild(row);
  /** @type {HTMLElement} */ (row.querySelector(".param-key")).focus();
  updatePreview();
});
addHeaderBtn.addEventListener("click", () => {
  clearStatus();
  const row = createParamRow("", "", "header");
  headersList.appendChild(row);
  /** @type {HTMLElement} */ (row.querySelector(".header-key")).focus();
  updatePreview();
});
showHeaderValues.addEventListener("change", () => {
  for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (
    headersList.querySelectorAll(".header-value")
  ))
    input.type = showHeaderValues.checked ? "text" : "password";
});
document.getElementById("read-response").addEventListener("change", (event) => {
  /** @type {HTMLFieldSetElement} */ (document.getElementById("response-fields")).disabled = !(
    /** @type {HTMLInputElement} */ (event.target).checked
  );
  updatePreview();
});
document.getElementById("duplicate-protection").addEventListener("change", (event) => {
  /** @type {HTMLInputElement} */ (document.getElementById("duplicate-window")).disabled = !(
    /** @type {HTMLInputElement} */ (event.target).checked
  );
});

const NON_PREVIEW_IDS = new Set([
  "template-name",
  "duplicate-window",
  "duplicate-protection",
  "show-header-values",
]);

function schedulePreviewUpdate() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(updatePreview, 120);
}

editorForm.addEventListener("input", (event) => {
  clearStatus();
  const target = /** @type {HTMLElement} */ (event.target);
  clearFieldErrorForTarget(target);
  if (!NON_PREVIEW_IDS.has(target.id)) schedulePreviewUpdate();
});

urlInput.addEventListener("blur", () => {
  const url = urlInput.value.trim();
  if (!url) return;
  try {
    prepareWebhook({ url, method: methodSelect.value, params: [] }, {});
    clearFieldErrorForTarget(urlInput);
  } catch (error) {
    setFieldError(urlInput, "webhook-url-error", t(error.message || "invalidEndpoint"));
  }
});

document.getElementById("duplicate-window").addEventListener("blur", (event) => {
  const input = /** @type {HTMLInputElement} */ (event.target);
  if (input.disabled) return;
  if (input.checkValidity()) clearFieldErrorForTarget(input);
  else
    setFieldError(input, "duplicate-window-error", input.validationMessage || t("requestFailed"));
});

for (const form of [ruleEditorForm, settingsFormEl]) {
  form.addEventListener("input", (event) => {
    clearStatus();
    clearFieldErrorForTarget(/** @type {HTMLElement} */ (event.target));
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || confirmDialog.open) return;
  if (statusNotice.classList.contains("visible")) {
    clearStatus();
    if (document.activeElement === document.body) document.getElementById("editor").focus();
  }
});

editorForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void handleSave();
});

ruleForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void handleSave();
});

document.getElementById("dismiss-status").addEventListener("click", () => {
  clearStatus();
  if (document.activeElement === document.body) {
    document.getElementById("editor").focus();
  }
});
statusNotice.addEventListener("pointerleave", dismissExpiredStatus);
statusNotice.addEventListener("focusout", () => setTimeout(dismissExpiredStatus, 0));
document
  .getElementById("empty-new-template")
  .addEventListener("click", () => runSafe(handleNewTemplate));
document.getElementById("empty-add-rule").addEventListener("click", () => runSafe(handleNewRule));

for (const button of /** @type {NodeListOf<HTMLElement>} */ (
  document.querySelectorAll("[data-variable]")
)) {
  button.addEventListener("click", () => {
    clearStatus();
    if (!lastValueInput?.isConnected) {
      const row = createParamRow();
      paramsList.appendChild(row);
      lastValueInput = row.querySelector(".param-value");
    }
    lastValueInput.setRangeText(
      button.dataset.variable,
      lastValueInput.selectionStart,
      lastValueInput.selectionEnd,
      "end",
    );
    lastValueInput.focus();
    updatePreview();
  });
}

function runRuleTest() {
  const matches = matchRule(
    {
      field: ruleFieldSelect.value,
      operator: ruleOperatorSelect.value,
      value: ruleValueInput.value,
    },
    {
      [ruleFieldSelect.value]: /** @type {HTMLInputElement} */ (
        document.getElementById("rule-sample")
      ).value,
    },
  );
  const result = document.getElementById("rule-test-result");
  const text = t(matches ? "ruleMatches" : "ruleNoMatch");
  result.textContent = text;
  result.classList.toggle("error", !matches);
  announce(text);
}

ruleTestForm.addEventListener("submit", (event) => {
  event.preventDefault();
  runRuleTest();
});

function reorderRuleListInPlace(orderedIds) {
  const byId = new Map();
  for (const li of /** @type {NodeListOf<HTMLElement>} */ (
    rulesListEl.querySelectorAll("li[data-id]")
  )) {
    byId.set(li.dataset.id, li);
  }
  const hasMoveBefore = typeof rulesListEl.moveBefore === "function";
  for (const id of orderedIds) {
    const li = byId.get(id);
    if (!li) continue;
    if (hasMoveBefore) rulesListEl.moveBefore(li, null);
    else rulesListEl.append(li);
  }
}

async function moveRule(direction) {
  const store = await loadStore();
  const ids = store.quickSendRules.map((rule) => rule.id);
  const from = ids.indexOf(currentRuleId);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= ids.length) return;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  await reorderQuickSendRules(ids);
  reorderRuleListInPlace(ids);
  const upBtn = /** @type {HTMLButtonElement} */ (document.getElementById("rule-up"));
  const downBtn = /** @type {HTMLButtonElement} */ (document.getElementById("rule-down"));
  const focused = document.activeElement;
  upBtn.disabled = to === 0;
  downBtn.disabled = to === ids.length - 1;
  if (focused === upBtn && upBtn.disabled && !downBtn.disabled) downBtn.focus();
  if (focused === downBtn && downBtn.disabled && !upBtn.disabled) upBtn.focus();
  showStatus(t("saved"));
}

document.getElementById("rule-up").addEventListener("click", () => runSafe(() => moveRule(-1)));
document.getElementById("rule-down").addEventListener("click", () => runSafe(() => moveRule(1)));
deleteBtn.addEventListener("click", () => runSafe(handleDelete));

themeSelect.addEventListener("change", async () => {
  const theme = themeSelect.value;
  const previousTheme = document.documentElement.dataset.theme || "system";
  themeSelect.disabled = true;
  try {
    await setTheme(theme);
    applyTheme(theme);
    showStatus(t("saved"));
  } catch (error) {
    themeSelect.value = previousTheme;
    showStatus(t(error.message), true);
  } finally {
    themeSelect.disabled = false;
    themeSelect.focus();
  }
});

async function saveNotifications() {
  const triggerEl = /** @type {HTMLElement | null} */ (document.activeElement);
  const mode = notificationSelect.value;
  const grantBtn = /** @type {HTMLButtonElement} */ (
    document.getElementById("grant-notification-permission")
  );
  notificationSelect.disabled = true;
  grantBtn.disabled = true;
  try {
    // Call from the change/click gesture before any other await.
    if (mode !== "off" && !(await chrome.permissions.request({ permissions: ["notifications"] })))
      throw new Error("notificationDenied");
    await setNotificationMode(mode);
    notificationMode = mode;
    showStatus(t("saved"));
  } catch (error) {
    notificationSelect.value = notificationMode;
    showStatus(t(error.message), true);
  } finally {
    notificationSelect.disabled = false;
    grantBtn.disabled = false;
    await refreshNotificationPermission();
    if (document.activeElement === document.body) {
      if (triggerEl === grantBtn && !document.getElementById("notification-permission").hidden) {
        grantBtn.focus();
      } else {
        notificationSelect.focus();
      }
    }
  }
}
notificationSelect.addEventListener("change", () => void saveNotifications());
document
  .getElementById("grant-notification-permission")
  .addEventListener("click", () => void saveNotifications());
chrome.permissions?.onRemoved?.addListener(() => void refreshNotificationPermission());
chrome.permissions?.onAdded?.addListener(() => void refreshNotificationPermission());
chrome.storage?.onChanged?.addListener((changes, area) => {
  if (area !== "local" || !changes.hooky?.newValue) return;
  const store = /** @type {import("../store.js").HookyStore} */ (changes.hooky.newValue);
  if (store.theme !== undefined) {
    const theme = store.theme || "system";
    themeSelect.value = theme;
    applyTheme(theme);
  }
});
window.addEventListener("focus", () => void refreshNotificationPermission());

// ─── Start ───

document.getElementById("version").textContent = `v${chrome.runtime.getManifest().version}`;

initSidebar();
applyI18n();
runSafe(async () => {
  await migrateFromLegacy();
  await renderAll();
});
