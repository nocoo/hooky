import { sendWebhook } from "./send.js";
import { openPanel } from "./feedback.js";
import { t } from "./i18n.js";
import { getPageContext } from "./pagecontext.js";

const PARENT_ID = "hooky-parent";
const PREFIX = "hooky-";
const STORE_KEY = "hooky";
/** @type {["page", "selection", "link", "image"]} */
const CONTEXTS = ["page", "selection", "link", "image"];

let menuQueue = Promise.resolve();

function createMenuItem(properties) {
  chrome.contextMenus.create(properties, () => {
    void chrome.runtime?.lastError;
  });
}

/**
 * Stable signature for template fields that affect context menu structure.
 *
 * @param {Array<{id: string, name?: string, url?: string}> | undefined} templates
 * @returns {string}
 */
export function menuSignature(templates) {
  const items = (templates || [])
    .filter((tpl) => tpl?.url?.trim())
    .map((tpl) => [tpl.id, tpl.name || ""]);
  return JSON.stringify(items);
}

/**
 * Build (or rebuild) the right-click context menu tree.
 *
 * Serializes concurrent rebuilds to prevent duplicate-id races across SW wakes
 * and storage updates. Templates without a URL are omitted from page menus.
 *
 * @param {Array<{id: string, name: string, url?: string}>} templates
 */
export function buildContextMenus(templates) {
  const prev = menuQueue;
  const task = (async () => {
    await prev;
    await chrome.contextMenus.removeAll();

    createMenuItem({
      id: "hooky-open-panel",
      title: t("openSendPanel"),
      contexts: ["action"],
    });
    createMenuItem({
      id: "hooky-view-result",
      title: t("viewLastResult"),
      contexts: ["action"],
    });

    const validTemplates = (templates || []).filter((tpl) => tpl?.url?.trim());
    if (validTemplates.length === 0) return;

    createMenuItem({
      id: PARENT_ID,
      title: "Hooky",
      contexts: CONTEXTS,
    });

    for (const tpl of validTemplates) {
      createMenuItem({
        id: `${PREFIX}${tpl.id}`,
        parentId: PARENT_ID,
        title: tpl.name || "Untitled",
        contexts: CONTEXTS,
      });
    }
    createMenuItem({
      id: "hooky-menu-divider",
      parentId: PARENT_ID,
      type: "separator",
      contexts: CONTEXTS,
    });
    createMenuItem({
      id: "hooky-menu-panel",
      parentId: PARENT_ID,
      title: t("openSendPanel"),
      contexts: CONTEXTS,
    });
    createMenuItem({
      id: "hooky-menu-result",
      parentId: PARENT_ID,
      title: t("viewLastResult"),
      contexts: CONTEXTS,
    });
  })();
  menuQueue = task.catch(() => {});
  return task;
}

/**
 * Handle a context menu click.
 *
 * Ignores clicks on the parent item or items not belonging to Hooky.
 * Extracts the template id from the menu item id, loads the template
 * from storage, gathers page context, executes the webhook, and
 * flashes a badge for feedback.
 *
 * @param {chrome.contextMenus.OnClickData} info
 * @param {chrome.tabs.Tab} tab
 */
export async function handleContextMenuClick(info, tab) {
  const menuId = String(info.menuItemId);

  if (
    ["hooky-open-panel", "hooky-view-result", "hooky-menu-panel", "hooky-menu-result"].includes(
      menuId,
    )
  ) {
    await openPanel({ showResult: ["hooky-view-result", "hooky-menu-result"].includes(menuId) });
    return;
  }

  // Ignore non-hooky items or parent click
  if (!menuId.startsWith(PREFIX) || menuId === PARENT_ID) return;

  const templateId = menuId.slice(PREFIX.length);

  // Load store and find template
  const data = await chrome.storage.local.get(STORE_KEY);
  const store = /** @type {import("./store.js").HookyStore | undefined} */ (data[STORE_KEY]);
  if (!store?.templates) return;

  const config = store.templates.find((tpl) => tpl.id === templateId);
  if (!config) return;
  if (!config.url?.trim()) {
    await sendWebhook(config, { page: {} }, { tab, source: "context" });
    return;
  }

  const context = await getPageContext(tab, config);
  if (typeof info.selectionText === "string") context.page.selection = info.selectionText;
  await sendWebhook(config, context, { tab, source: "context" });
}
