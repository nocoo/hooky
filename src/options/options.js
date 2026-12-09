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
import { buildHeaders, previewRequest } from "../webhook.js";
import { validateResponseConfig } from "../response.js";

// ─── DOM refs ───

const templateListEl = document.getElementById("template-list");
const themeSelect = /** @type {HTMLSelectElement} */ (document.getElementById("theme-select"));
const notificationSelect = /** @type {HTMLSelectElement} */ (
  document.getElementById("notification-mode")
);

const editorTitle = document.getElementById("editor-title");
const editorEmpty = document.getElementById("editor-empty");
const editorForm = document.getElementById("editor-form");
const ruleEditorForm = document.getElementById("rule-editor-form");
const rulesManager = document.getElementById("rules-manager");
const settingsFormEl = document.getElementById("settings-form");
const editorActions = document.getElementById("editor-actions");
const nameInput = /** @type {HTMLInputElement} */ (document.getElementById("template-name"));
const urlInput = /** @type {HTMLInputElement} */ (document.getElementById("webhook-url"));
const methodSelect = /** @type {HTMLSelectElement} */ (document.getElementById("http-method"));
const paramsList = document.getElementById("params-list");
const addParamBtn = document.getElementById("add-param");
const headersList = document.getElementById("headers-list");
const showHeaderValues = /** @type {HTMLInputElement} */ (
  document.getElementById("show-header-values")
);
const saveBtn = /** @type {HTMLButtonElement} */ (document.getElementById("save"));
const statusEl = document.getElementById("status");
const statusNotice = document.getElementById("settings-feedback");
const deleteBtn = document.getElementById("delete-template");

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
let statusExpired = false;
let notificationMode = "off";
let notificationCheck = 0;

// ─── Sidebar navigation ───

function initSidebar() {
  const navBtns = /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll(".sidebar-nav-btn")
  );
  for (const btn of navBtns) {
    btn.addEventListener("click", () => {
      const panelId = btn.dataset.panel;
      const panel = document.getElementById(panelId);
      if (!panel) return;

      if (panel.classList.contains("active")) return; // already active, no-op

      openPanel(panelId);

      // Navigate to the correct right-pane view
      if (panelId === "panel-webhooks") {
        navigateToWebhooks();
      } else if (panelId === "panel-rules") {
        navigateToRules();
      } else if (panelId === "panel-settings") {
        navigateToSettings();
      }
    });
  }

  // Settings list items (static in HTML)
  for (const li of /** @type {HTMLCollectionOf<HTMLElement>} */ (settingsListEl.children)) {
    li.addEventListener("click", () => {
      selectSettingsItem(li.dataset.settings);
    });
  }
}

async function navigateToWebhooks() {
  const store = await loadStore();
  if (currentTemplateId && store.templates.find((t) => t.id === currentTemplateId)) {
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

function createParamRow(key = "", value = "", kind = "param") {
  const row = document.createElement("div");
  row.className = "param-row";

  const keyInput = document.createElement("input");
  keyInput.type = "text";
  keyInput.placeholder = t("paramKeyPlaceholder");
  keyInput.value = key;
  keyInput.className = `${kind}-key`;
  keyInput.setAttribute("aria-label", t("paramKeyPlaceholder"));

  const valueInput = document.createElement(kind === "header" ? "input" : "textarea");
  if (kind === "header") {
    /** @type {HTMLInputElement} */ (valueInput).type = showHeaderValues.checked
      ? "text"
      : "password";
    /** @type {HTMLInputElement} */ (valueInput).autocomplete = "off";
  } else {
    /** @type {HTMLTextAreaElement} */ (valueInput).rows = 1;
  }
  valueInput.placeholder = t("paramValuePlaceholder");
  valueInput.value = value;
  valueInput.className = `${kind}-value`;
  valueInput.setAttribute("aria-label", t("paramValuePlaceholder"));
  valueInput.addEventListener("focus", () => {
    lastValueInput = valueInput;
  });

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "btn-remove";
  removeBtn.innerHTML =
    '<svg class="icon" data-lucide="x" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>';
  removeBtn.setAttribute("aria-label", t("removeParam"));
  removeBtn.addEventListener("click", () => {
    clearStatus();
    row.remove();
    updatePreview();
  });

  row.appendChild(keyInput);
  row.appendChild(valueInput);
  row.appendChild(removeBtn);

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

// ─── Save feedback ───

function clearStatus() {
  clearTimeout(statusTimer);
  statusExpired = false;
  statusEl.classList.remove("visible");
  statusNotice.hidden = true;
}

function dismissExpiredStatus() {
  if (statusExpired && !statusNotice.matches(":hover, :focus-within")) clearStatus();
}

function showStatus(message, error = false) {
  clearStatus();
  statusNotice.hidden = false;
  statusNotice.classList.toggle("error", error);
  statusEl.setAttribute("role", error ? "alert" : "status");
  statusEl.setAttribute("aria-live", error ? "assertive" : "polite");
  statusEl.textContent = message;
  statusEl.classList.toggle("error", error);
  statusEl.classList.add("visible");
  if (!error)
    statusTimer = setTimeout(() => {
      statusExpired = true;
      dismissExpiredStatus();
    }, 8000);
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
  const url = urlInput.value || "https://example.com/webhook";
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

function makeKeyboardItem(li) {
  li.setAttribute("role", "button");
  li.tabIndex = 0;
}

// ─── Editor state ───

function showEditorEmpty() {
  editorMode = null;
  currentTemplateId = null;
  currentRuleId = null;
  currentSettingsItem = null;
  editorEmpty.style.display = "flex";
  editorForm.style.display = "none";
  ruleEditorForm.style.display = "none";
  rulesManager.style.display = "none";
  settingsFormEl.style.display = "none";
  editorActions.style.display = "none";
  editorTitle.textContent = t("webhookDetail");
}

function showTemplateEditor() {
  editorMode = "template";
  currentRuleId = null;
  currentSettingsItem = null;
  editorEmpty.style.display = "none";
  editorForm.style.display = "block";
  ruleEditorForm.style.display = "none";
  rulesManager.style.display = "none";
  settingsFormEl.style.display = "none";
  editorActions.style.display = "flex";
  editorTitle.textContent = t("webhookDetail");
}

function showRuleEditor() {
  clearStatus();
  editorMode = "rule";
  currentTemplateId = null;
  currentSettingsItem = null;
  editorEmpty.style.display = "none";
  editorForm.style.display = "none";
  ruleEditorForm.style.display = "block";
  rulesManager.style.display = "none";
  settingsFormEl.style.display = "none";
  editorActions.style.display = "flex";
  editorTitle.textContent = t("ruleDetail");
}

function showRulesManager(store) {
  editorMode = "rules-list";
  currentTemplateId = null;
  currentRuleId = null;
  currentSettingsItem = null;
  editorEmpty.style.display = "none";
  editorForm.style.display = "none";
  ruleEditorForm.style.display = "none";
  rulesManager.style.display = "block";
  settingsFormEl.style.display = "none";
  editorActions.style.display = "none";
  editorTitle.textContent = t("quickSendRules");

  // Show/hide no-rules message
  const rules = store.quickSendRules || [];
  if (rules.length === 0) {
    noRulesEl.classList.remove("hidden");
  } else {
    noRulesEl.classList.add("hidden");
  }
}

function showSettings(store) {
  editorMode = "settings";
  currentTemplateId = null;
  currentRuleId = null;
  editorEmpty.style.display = "none";
  editorForm.style.display = "none";
  ruleEditorForm.style.display = "none";
  rulesManager.style.display = "none";
  settingsFormEl.style.display = "block";
  editorActions.style.display = "none";
  editorTitle.textContent = t("settingsDetail");

  // Sync settings state
  const theme = store.theme || "system";
  themeSelect.value = theme;
  applyTheme(theme);
  notificationMode = store.notificationMode || "off";
  notificationSelect.value = notificationMode;
  refreshNotificationPermission();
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
  for (const li of /** @type {HTMLCollectionOf<HTMLElement>} */ (settingsListEl.children)) {
    li.classList.toggle("active", li.dataset.settings === itemKey);
  }
}

// ─── Template list ───

function renderTemplateList(templates, activeId) {
  templateListEl.innerHTML = "";

  // "+ New Webhook" action item (always first)
  const newLi = document.createElement("li");
  newLi.className = "new-item";
  newLi.id = "new-template";
  makeKeyboardItem(newLi);

  const newIcon = document.createElement("span");
  newIcon.className = "new-icon";
  newIcon.innerHTML =
    '<svg class="icon" data-lucide="plus" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ><path d="M5 12h14" /><path d="M12 5v14" /></svg>';

  const newLabel = document.createElement("span");
  newLabel.textContent = t("newWebhook");

  newLi.appendChild(newIcon);
  newLi.appendChild(newLabel);
  newLi.addEventListener("click", handleNewTemplate);
  templateListEl.appendChild(newLi);

  for (const tpl of templates) {
    const li = document.createElement("li");
    li.dataset.id = tpl.id;
    makeKeyboardItem(li);
    if (editorMode === "template" && tpl.id === activeId) li.classList.add("active");

    const nameSpan = document.createElement("span");
    nameSpan.className = "template-name";
    nameSpan.textContent = tpl.name || t("defaultTemplateName");

    li.insertAdjacentHTML(
      "beforeend",
      '<svg class="icon" data-lucide="link" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>',
    );
    li.appendChild(nameSpan);
    li.addEventListener("click", () => selectTemplate(tpl.id));
    templateListEl.appendChild(li);
  }
}

async function handleNewTemplate() {
  const tpl = await createTemplate(t("defaultTemplateName"));
  currentTemplateId = tpl.id;
  editorMode = "template";
  openPanel("panel-webhooks");
  await renderAll();
}

async function selectTemplate(id) {
  currentTemplateId = id;
  const store = await loadStore();
  const tpl = store.templates.find((t) => t.id === id);
  if (!tpl) return;

  // Ensure webhooks panel is active in sidebar
  openPanel("panel-webhooks");

  showTemplateEditor();

  // Highlight in template list
  for (const li of /** @type {HTMLCollectionOf<HTMLElement>} */ (templateListEl.children)) {
    li.classList.toggle("active", li.dataset.id === id);
  }

  // Clear rule list highlights
  for (const li of rulesListEl.children) {
    li.classList.remove("active");
  }

  // Fill form
  nameInput.value = tpl.name || "";
  urlInput.value = tpl.url || "";
  methodSelect.value = tpl.method || "POST";

  paramsList.innerHTML = "";
  if (tpl.params) {
    for (const { key, value } of tpl.params) {
      paramsList.appendChild(createParamRow(key, value));
    }
  }
  showHeaderValues.checked = false;
  headersList.replaceChildren();
  for (const { key, value } of tpl.headers || [])
    headersList.appendChild(createParamRow(key, value, "header"));
  /** @type {HTMLDetailsElement} */ (document.getElementById("template-advanced")).open = false;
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
  rulesListEl.innerHTML = "";

  // "+ Add Rule" action item (always first)
  const newLi = document.createElement("li");
  newLi.className = "new-item";
  newLi.id = "add-rule";
  makeKeyboardItem(newLi);

  const newIcon = document.createElement("span");
  newIcon.className = "new-icon";
  newIcon.innerHTML =
    '<svg class="icon" data-lucide="plus" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ><path d="M5 12h14" /><path d="M12 5v14" /></svg>';

  const newLabel = document.createElement("span");
  newLabel.textContent = t("addRule");

  newLi.appendChild(newIcon);
  newLi.appendChild(newLabel);
  newLi.addEventListener("click", handleNewRule);
  rulesListEl.appendChild(newLi);

  for (const rule of rules) {
    const li = document.createElement("li");
    li.dataset.id = rule.id;
    makeKeyboardItem(li);
    if (editorMode === "rule" && rule.id === currentRuleId) li.classList.add("active");
    if (!rule.enabled) li.classList.add("disabled");

    const summary = document.createElement("span");
    summary.className = "rule-summary";

    const fieldSpan = document.createElement("span");
    fieldSpan.className = "rule-field";
    fieldSpan.textContent = rule.field === "url" ? t("ruleFieldUrl") : t("ruleFieldTitle");

    const opSpan = document.createElement("span");
    opSpan.className = "rule-operator";
    opSpan.textContent = ` ${getOperatorLabel(rule.operator)} `;

    const valSpan = document.createElement("span");
    valSpan.className = "rule-value";
    valSpan.textContent = rule.value || "...";

    summary.appendChild(fieldSpan);
    summary.appendChild(opSpan);
    summary.appendChild(valSpan);

    li.insertAdjacentHTML(
      "beforeend",
      '<svg class="icon" data-lucide="zap" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ><path d="M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z" /></svg>',
    );
    li.appendChild(summary);
    li.addEventListener("click", () => selectRule(rule.id));

    rulesListEl.appendChild(li);
  }
}

async function handleNewRule() {
  const store = await loadStore();
  if (store.templates.length === 0) {
    noRulesEl.textContent = t("createTemplateFirst");
    noRulesEl.classList.remove("hidden");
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
  const rule = store.quickSendRules.find((r) => r.id === id);
  if (!rule) return;

  showRuleEditor();

  // Highlight in rules list
  for (const li of /** @type {HTMLCollectionOf<HTMLElement>} */ (rulesListEl.children)) {
    li.classList.toggle("active", li.dataset.id === id);
  }

  // Clear template list highlights
  for (const li of templateListEl.children) {
    li.classList.remove("active");
  }

  // Fill rule form
  ruleFieldSelect.value = rule.field;
  ruleOperatorSelect.value = rule.operator;
  ruleValueInput.value = rule.value || "";
  ruleEnabledToggle.checked = rule.enabled;

  // Populate template dropdown
  populateRuleTemplateSelect(store.templates, rule.templateId);
  /** @type {HTMLButtonElement} */ (document.getElementById("rule-up")).disabled =
    store.quickSendRules[0].id === id;
  /** @type {HTMLButtonElement} */ (document.getElementById("rule-down")).disabled =
    store.quickSendRules.at(-1).id === id;
  document.getElementById("rule-test-result").textContent = "";
}

function populateRuleTemplateSelect(templates, selectedId) {
  ruleTemplateSelect.innerHTML = "";
  for (const tpl of templates) {
    const option = document.createElement("option");
    option.value = tpl.id;
    option.textContent = tpl.name || t("defaultTemplateName");
    if (tpl.id === selectedId) option.selected = true;
    ruleTemplateSelect.appendChild(option);
  }
}

// ─── Save ───

async function saveCurrentTemplate() {
  if (!currentTemplateId) return;
  if (!urlInput.reportValidity()) return;
  const duplicateProtectionEl = /** @type {HTMLInputElement} */ (
    document.getElementById("duplicate-protection")
  );
  const duplicateWindowEl = /** @type {HTMLInputElement} */ (
    document.getElementById("duplicate-window")
  );
  if (duplicateProtectionEl.checked && !duplicateWindowEl.reportValidity()) return;

  const changes = {
    name: nameInput.value.trim() || t("defaultTemplateName"),
    url: urlInput.value.trim(),
    method: methodSelect.value,
    params: getParams(),
    headers: getParams(headersList, "header"),
    response: getResponseConfig(),
    duplicateWindow: duplicateProtectionEl.checked ? Number(duplicateWindowEl.value) : 0,
  };

  buildHeaders(changes.headers, { send: { id: "{{send.id}}" } });
  validateResponseConfig(changes.response);

  await updateTemplate(currentTemplateId, changes);

  // Update sidebar name
  const li = templateListEl.querySelector(`[data-id="${currentTemplateId}"]`);
  if (li) {
    const nameSpan = li.querySelector(".template-name");
    if (nameSpan) nameSpan.textContent = changes.name;
  }

  showStatus(t("saved"));
}

async function saveCurrentRule() {
  if (!currentRuleId) return;
  if (ruleOperatorSelect.value === "matches") {
    try {
      new RegExp(ruleValueInput.value, "i");
    } catch {
      showStatus(t("invalidRegex"), true);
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

  // Re-render rules list to update summary and no-rules message
  const store = await loadStore();
  renderRulesList(store.quickSendRules);
  const rules = store.quickSendRules || [];
  if (rules.length === 0) {
    noRulesEl.classList.remove("hidden");
  } else {
    noRulesEl.classList.add("hidden");
  }

  showStatus(t("saved"));
}

async function handleSave() {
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
  }
}

// ─── Delete ───

async function deleteCurrentTemplate() {
  if (!currentTemplateId) return;

  const store = await loadStore();
  const tpl = store.templates.find((t) => t.id === currentTemplateId);
  const name = tpl?.name || t("defaultTemplateName");

  if (!confirm(t("deleteConfirm", [name]))) return;

  await deleteTemplate(currentTemplateId);
  currentTemplateId = null;
  editorMode = null;
  await renderAll();
}

async function deleteCurrentRule() {
  if (!currentRuleId) return;

  await deleteQuickSendRule(currentRuleId);
  currentRuleId = null;
  // Stay in rules context — show rules manager
  editorMode = "rules-list";
  await renderAll();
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
    p.querySelector(".sidebar-nav-btn").setAttribute("aria-expanded", String(active));
    /** @type {HTMLElement} */ (p.querySelector(".sidebar-panel-content")).inert = !active;
  }
}

// ─── Init ───

async function renderAll() {
  const store = await loadStore();
  applyTheme(store.theme);
  renderTemplateList(store.templates, currentTemplateId);

  if (editorMode === "template") {
    if (currentTemplateId && store.templates.find((t) => t.id === currentTemplateId)) {
      await selectTemplate(currentTemplateId);
    } else if (store.templates.length > 0) {
      await selectTemplate(store.templates[0].id);
    } else {
      showEditorEmpty();
    }
  } else if (editorMode === "rule") {
    renderRulesList(store.quickSendRules);
    if (currentRuleId && store.quickSendRules.find((r) => r.id === currentRuleId)) {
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
    // Initial load — select first template if available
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
  /** @type {HTMLElement} */ (row.querySelector(".param-value")).focus();
  updatePreview();
});
document.getElementById("add-header").addEventListener("click", () => {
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

editorForm.addEventListener("input", updatePreview);
for (const form of [editorForm, ruleEditorForm, settingsFormEl])
  form.addEventListener("input", clearStatus);
document.getElementById("dismiss-status").addEventListener("click", clearStatus);
statusNotice.addEventListener("pointerleave", dismissExpiredStatus);
statusNotice.addEventListener("focusout", () => setTimeout(dismissExpiredStatus, 0));
document.getElementById("empty-new-template").addEventListener("click", handleNewTemplate);
document.getElementById("empty-add-rule").addEventListener("click", handleNewRule);
for (const list of [templateListEl, rulesListEl, settingsListEl]) {
  list.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      /** @type {HTMLElement} */ (event.target).closest("li").click();
    }
  });
}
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
document.getElementById("test-rule").addEventListener("click", () => {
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
  result.textContent = t(matches ? "ruleMatches" : "ruleNoMatch");
  result.classList.toggle("error", !matches);
});
async function moveRule(direction) {
  const store = await loadStore();
  const ids = store.quickSendRules.map((rule) => rule.id);
  const from = ids.indexOf(currentRuleId);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= ids.length) return;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  await reorderQuickSendRules(ids);
  renderRulesList((await loadStore()).quickSendRules);
  /** @type {HTMLButtonElement} */ (document.getElementById("rule-up")).disabled = to === 0;
  /** @type {HTMLButtonElement} */ (document.getElementById("rule-down")).disabled =
    to === ids.length - 1;
  showStatus(t("saved"));
}
document
  .getElementById("rule-up")
  .addEventListener("click", () => moveRule(-1).catch((error) => showStatus(error.message, true)));
document
  .getElementById("rule-down")
  .addEventListener("click", () => moveRule(1).catch((error) => showStatus(error.message, true)));

saveBtn.addEventListener("click", handleSave);
deleteBtn.addEventListener("click", handleDelete);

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
  }
});

async function saveNotifications() {
  const mode = notificationSelect.value;
  const grantBtn = /** @type {HTMLButtonElement} */ (
    document.getElementById("grant-notification-permission")
  );
  notificationSelect.disabled = true;
  grantBtn.disabled = true;
  try {
    // Call from the change gesture before any other await.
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
  }
}
notificationSelect.addEventListener("change", saveNotifications);
document
  .getElementById("grant-notification-permission")
  .addEventListener("click", saveNotifications);
chrome.permissions?.onRemoved?.addListener(refreshNotificationPermission);
chrome.permissions?.onAdded?.addListener(refreshNotificationPermission);
window.addEventListener("focus", refreshNotificationPermission);

// ─── Start ───

document.getElementById("version").textContent = `v${chrome.runtime.getManifest().version}`;

initSidebar();
applyI18n();
migrateFromLegacy()
  .then(renderAll)
  .catch((error) => showStatus(error.message, true));
