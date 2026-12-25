const fs = require("node:fs/promises");
const path = require("node:path");
const { typographyViolations } = require("./typography.cjs");

/** Real Chrome boundary checks: extension messaging, service worker fetch, storage and page injection. */
async function runCaptureScenarios({ browser, extensionId, port, requests, assert }) {
  const extension = `chrome-extension://${extensionId}/`;
  const origin = `http://127.0.0.1:${port}`;
  const options = await browser.newPage();
  await options.setViewport({ width: 800, height: 600 });
  await options.goto(`${extension}src/options/options.html`);
  await options.waitForSelector("#params-list .param-value");
  const permissions = await options.evaluate(async () => {
    const manifest = chrome.runtime.getManifest();
    return {
      notifications: await chrome.permissions.contains({ permissions: ["notifications"] }),
      declared: [...manifest.permissions, ...manifest.optional_permissions],
    };
  });
  assert(!permissions.notifications, "Optional notifications are absent on a fresh install");
  assert(
    !permissions.declared.some((permission) => permission.startsWith("clipboard")),
    "The installed extension declares no clipboard permission",
  );
  await options.$eval(
    "#webhook-url",
    (input, url) => {
      input.value = url;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    `${origin}/capture`,
  );
  for (const [key, value] of [
    ["notes", "{{page.selection}}"],
    ["request_id", "{{send.id}}"],
  ]) {
    await options.click("#add-param");
    await options.type("#params-list .param-row:last-child .param-key", key);
    await options.type("#params-list .param-row:last-child .param-value", value);
  }
  await options.click("#template-advanced > summary");
  for (const [key, value] of [
    ["Authorization", "Bearer e2e-secret"],
    ["Idempotency-Key", "{{send.id}}"],
  ]) {
    await options.click("#add-header");
    await options.type("#headers-list .param-row:last-child .header-key", key);
    await options.type("#headers-list .param-row:last-child .header-value", value);
  }
  await options.$eval("#read-response", (el) => el.scrollIntoView({ block: "center" }));
  await options.click("#read-response");
  await options.waitForFunction(
    () =>
      document.getElementById("read-response").checked &&
      !document.getElementById("response-fields").disabled,
  );
  await options.type("#response-message-path", "data.message");
  await options.type("#response-id-path", "data.id");
  await options.type("#response-success-path", "saved");
  await options.$eval("#duplicate-protection", (el) => el.scrollIntoView({ block: "center" }));
  await options.click("#duplicate-protection");
  await options.click("#save");
  await options.waitForFunction(
    () =>
      document.getElementById("status").textContent === "Saved!" &&
      !document.getElementById("save").disabled,
  );
  const template = await options.evaluate(
    async () => (await chrome.storage.local.get("hooky")).hooky.templates[0],
  );
  assert(
    template.headers.length === 2 && template.response.enabled && template.duplicateWindow === 10,
    "Options save per-template headers, receipt rules and the duplicate window",
  );
  const settingsPreview = await options.$eval("#request-preview", (el) => el.textContent);
  assert(
    settingsPreview.includes("authorization: ••••") && !settingsPreview.includes("e2e-secret"),
    "Native settings preview masks authentication",
  );
  await fs.mkdir(path.resolve("dist/verification"), { recursive: true });
  assert(
    await options.$$eval("button, [role=button]", (buttons) =>
      buttons.every((el) => el.querySelector("svg[data-lucide]")),
    ),
    "Settings: Every action and sidebar item has an official Lucide icon",
  );
  assert(
    await options.evaluate(
      () =>
        getComputedStyle(document.getElementById("save")).fontSize === "14px" &&
        getComputedStyle(document.getElementById("save")).textTransform === "none" &&
        getComputedStyle(document.getElementById("add-param")).fontSize === "13px",
    ),
    "Settings: Primary actions use 14px and compact actions use 13px Basalt sentence-case text",
  );
  assert(
    await options.$$eval("[data-variable]", (buttons) =>
      buttons.every(
        (el) =>
          getComputedStyle(el).fontSize === "11px" &&
          getComputedStyle(el).textTransform === "none" &&
          el.textContent === el.dataset.variable,
      ),
    ),
    "Settings: Variable insertions retain literal case at the 11px Basalt micro size",
  );
  assert(
    await options.evaluate(() =>
      ["template-name", "webhook-url", "http-method"].every((id) => {
        const field = getComputedStyle(document.getElementById(id));
        const label = getComputedStyle(document.querySelector(`label[for="${id}"]`));
        return (
          field.fontSize === "14px" &&
          label.fontSize === "14px" &&
          field.fontFamily === label.fontFamily &&
          field.lineHeight === label.lineHeight
        );
      }),
    ),
    "Settings: Name, URL and method labels match their input values at 14px, overriding Chrome's 75% body style",
  );
  assert(
    await options.evaluate(() => {
      const version = document.getElementById("version");
      const brand = document.querySelector(".sidebar-header .brand");
      const link = document.querySelector(".maker-link");
      return (
        version.textContent === `v${chrome.runtime.getManifest().version}` &&
        version.getBoundingClientRect().left >= brand.getBoundingClientRect().right - 1 &&
        link.href === "https://hexly.ai/" &&
        link.rel.includes("noopener") &&
        link.querySelector(".maker-copy")?.getAttribute("lang") === "en" &&
        !document.querySelector('[data-i18n="localSettings"], [data-i18n="productTagline"]')
      );
    }),
    "Settings: Basalt SidebarBrand version pill and maker link replace redundant slogans",
  );
  for (const theme of ["light", "dark"]) {
    await options.evaluate(async (theme) => {
      document.documentElement.dataset.theme = theme;
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((animation) => animation.effect.getTiming().iterations !== Infinity)
          .map((animation) => animation.finished),
      );
    }, theme);
    await options.setViewport({ width: 1440, height: 1000 });
    const violations = await options.evaluate(typographyViolations);
    assert(
      violations.length === 0,
      `Settings: Only canonical Basalt 11-24px computed text in ${theme} (${JSON.stringify(violations)})`,
    );
    await options.$eval(".editor-main", (el) => el.scrollIntoView({ block: "start" }));
    await options.screenshot({
      path: path.resolve(`dist/verification/settings-typography-${theme}.png`),
    });
    await options.$eval(".sidebar-note", (el) => el.scrollIntoView({ block: "center" }));
    await (
      await options.$(".sidebar-note")
    ).screenshot({
      path: path.resolve(`dist/verification/settings-signature-${theme}.png`),
    });
  }
  for (const width of [600, 390]) {
    await options.setViewport({ width, height: 800 });
    assert(
      await options.evaluate(() => {
        const note = document.querySelector(".sidebar-note");
        return (
          getComputedStyle(note).display !== "none" &&
          note.scrollWidth <= note.clientWidth &&
          document.getElementById("version").getBoundingClientRect().height > 0
        );
      }),
      `Settings: Signature and version remain available at ${width}px`,
    );
    assert(
      await options.$$eval("button", (buttons) =>
        buttons
          .filter((el) => el.getBoundingClientRect().width > 0)
          .every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
      `Settings: Button icons and text fit at ${width}px`,
    );
    const violations = await options.evaluate(typographyViolations);
    assert(
      violations.length === 0,
      `Settings: Responsive typography uses only canonical Basalt sizes at ${width}px (${JSON.stringify(violations)})`,
    );
  }
  await options.setViewport({ width: 800, height: 600 });
  // Exercise native <dialog> delete confirmation: confirm A, then Esc-cancel B must NOT delete B (NEW-P1-1)
  await options.click("#new-template");
  await options.waitForFunction(
    () => document.querySelectorAll("#template-list li:not(.new-item)").length === 2,
  );
  await options.click("#new-template");
  await options.waitForFunction(
    () => document.querySelectorAll("#template-list li:not(.new-item)").length === 3,
  );
  await options.click("#delete-template");
  await options.waitForFunction(() => document.getElementById("confirm-dialog").open);
  assert(
    await options.evaluate(
      () => document.activeElement === document.getElementById("confirm-cancel"),
    ),
    "Settings: Native delete confirmation dialog focuses Cancel by default",
  );
  await options.click("#confirm-delete");
  await options.waitForFunction(
    () =>
      !document.getElementById("confirm-dialog").open &&
      document.querySelectorAll("#template-list li:not(.new-item)").length === 2,
  );
  // Now trigger delete on the second temporary template: returnValue must reset before Esc/close (NEW-P1-1)
  await options.click("#template-list li:not(.new-item):last-child button");
  await options.click("#delete-template");
  await options.waitForFunction(() => document.getElementById("confirm-dialog").open);
  assert(
    await options.evaluate(() => document.getElementById("confirm-dialog").returnValue === ""),
    "Settings: Delete dialog resets stale returnValue before reopening",
  );
  await options.keyboard.press("Escape");
  await options.waitForFunction(() => !document.getElementById("confirm-dialog").open);
  await new Promise((r) => setTimeout(r, 200));
  assert(
    await options.evaluate(
      async () =>
        document.querySelectorAll("#template-list li:not(.new-item)").length === 2 &&
        (await chrome.storage.local.get("hooky")).hooky.templates.length === 2 &&
        document.getElementById("confirm-dialog").returnValue === "",
    ),
    "Settings: Pressing Escape after a previous delete confirmation cancels without deleting",
  );
  // Clean up the remaining temporary template and re-select the primary E2E template
  await options.click("#delete-template");
  await options.waitForFunction(() => document.getElementById("confirm-dialog").open);
  await options.click("#confirm-delete");
  await options.waitForFunction(
    () =>
      !document.getElementById("confirm-dialog").open &&
      document.querySelectorAll("#template-list li:not(.new-item)").length === 1,
  );

  // Exercise inline form validation targeting exact fields and clearing stale errors (NEW-P1-2)
  await options.$eval("#response-id-path", (el) => {
    el.value = "bad..id";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await options.click("#save");
  await options.waitForFunction(
    () => document.getElementById("response-id-path").getAttribute("aria-invalid") === "true",
  );
  assert(
    await options.evaluate(
      () =>
        document.activeElement === document.getElementById("response-id-path") &&
        document.getElementById("response-message-path").getAttribute("aria-invalid") === null &&
        !document.getElementById("response-error").hidden,
    ),
    "Settings: Invalid response receipt path flags and focuses #response-id-path specifically",
  );
  await options.$eval("#response-id-path", (el) => {
    el.value = "data.id";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert(
    await options.evaluate(
      () =>
        document.getElementById("response-id-path").getAttribute("aria-invalid") === null &&
        document.getElementById("response-error").textContent === "",
    ),
    "Settings: Editing an errored input clears both aria-invalid and its inline error text",
  );
  // Test dynamic header validation error wiring & cleanup
  await options.click("#add-header");
  await options.$eval("#headers-list .param-row:last-child .header-key", (el) => {
    el.value = "bad header";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await options.click("#save");
  await options.waitForFunction(() => !document.getElementById("headers-error").hidden);
  assert(
    await options.evaluate(() => {
      const badKey = document.querySelector("#headers-list .param-row:last-child .header-key");
      return (
        badKey.getAttribute("aria-invalid") === "true" &&
        badKey.getAttribute("aria-describedby") === "headers-error" &&
        badKey.getAttribute("aria-label") !==
          document.querySelector("#params-list .param-key")?.getAttribute("aria-label")
      );
    }),
    "Settings: Invalid dynamic header wires aria-invalid, aria-describedby, and header-specific aria-label",
  );
  await options.click("#headers-list .param-row:last-child .btn-remove");
  await options.click("#save");
  await options.waitForFunction(
    () =>
      document.getElementById("status").textContent === "Saved!" &&
      !document.getElementById("save").disabled,
  );
  assert(
    await options.evaluate(
      () => document.querySelectorAll("#headers-list [aria-invalid]").length === 0,
    ),
    "Settings: Saving clears stale aria-invalid attributes on dynamic header inputs",
  );

  await options.screenshot({
    path: path.resolve("dist/verification/options-capture.png"),
    fullPage: true,
  });
  await options.close();

  const article = await browser.newPage();
  await article.goto(`${origin}/article`);
  const workerTarget = await browser.waitForTarget(
    (target) => target.type() === "service_worker" && target.url().startsWith(extension),
  );
  const worker = await workerTarget.worker();
  const tab = await worker.evaluate(
    async (url) => (await chrome.tabs.query({ url }))[0],
    `${origin}/article`,
  );

  const popup = await browser.newPage();
  await popup.goto(`${extension}src/popup/popup.html`);
  await popup.waitForSelector(".param-item textarea");
  assert(
    await popup.evaluate(
      () =>
        !document.getElementById("popup-preview-details").open &&
        document.getElementById("popup-request-preview").textContent === "",
    ),
    "Popup: Collapsed request preview defers formatting on initial open",
  );
  const manual = "  pasted {{page.title}}\nline two  ";
  await popup.$$eval(
    ".param-item textarea",
    (fields, text) => {
      fields[1].value = text;
      fields[1].dispatchEvent(new Event("input", { bubbles: true }));
    },
    manual,
  );
  await popup.click("#popup-preview-details > summary");
  await popup.waitForFunction(() =>
    document.getElementById("popup-request-preview").textContent.includes("pasted {{page.title}}"),
  );
  const preview = await popup.$eval("#popup-request-preview", (el) => el.textContent);
  assert(
    preview.includes("authorization: ••••") &&
      !preview.includes("e2e-secret") &&
      preview.includes("pasted {{page.title}}"),
    "Native send preview masks headers while retaining edited text",
  );
  await popup.click("#send-btn");
  await popup.waitForFunction(
    () =>
      !document.getElementById("send-btn").disabled &&
      document.getElementById("last-result-id").textContent,
  );
  let result = await popup.evaluate(
    async () => (await chrome.storage.session.get("hookyLastResult")).hookyLastResult,
  );
  const firstId = result.id;
  let received = requests.at(-1);
  assert(
    received.headers.authorization === "Bearer e2e-secret",
    "Chrome sends the configured Authorization header",
  );
  assert(
    received.body.request_id === result.id && received.headers["idempotency-key"] === result.id,
    "Chrome shares one UUID between body, header and result",
  );
  assert(
    received.body.notes === manual,
    "Native popup send preserves manual whitespace, newlines and literal variables",
  );
  assert(
    result.status === 201 && result.business === "matched" && result.ok,
    "HTTP evidence and configured business success are both retained",
  );
  assert(
    await popup.$eval(
      "#response-fields-summary",
      (el) => el.textContent.includes("server-only receipt") && !el.querySelector("b"),
    ),
    "Native receipt rendering treats HTML as text",
  );
  const count = requests.length;
  await popup.click("#send-btn");
  await popup.waitForFunction(
    () =>
      !document.getElementById("duplicate-actions").hidden &&
      !document.getElementById("send-anyway").disabled,
  );
  assert(
    requests.length === count,
    "A completed duplicate is stopped before making a second request",
  );
  assert(
    await popup.evaluate(
      () =>
        document.getElementById("send-btn").hidden &&
        !document.getElementById("send-anyway").hidden &&
        !!document.getElementById("send-anyway").closest("footer") &&
        document.activeElement !== document.body,
    ),
    "Duplicate confirmation has one explicit footer send action and keeps focus inside popup",
  );
  await popup.screenshot({
    path: path.resolve("dist/verification/duplicate-result.png"),
    fullPage: true,
  });
  await popup.click("#send-anyway");
  await popup.waitForFunction(
    () =>
      !document.getElementById("send-btn").disabled &&
      document.getElementById("duplicate-actions").hidden &&
      !document.getElementById("last-result-status").textContent.includes("Sending"),
  );
  result = await popup.evaluate(
    async () => (await chrome.storage.session.get("hookyLastResult")).hookyLastResult,
  );
  assert(
    requests.length === count + 1 && result.id !== firstId,
    "Explicit Send anyway creates one new logical send",
  );
  assert(requests.at(-1).body.notes === manual, "Explicit repeat uses the original capture");
  assert(
    await popup.evaluate(
      async () =>
        (await chrome.storage.local.get("hooky")).hooky.templates[0].params[1].value ===
        "{{page.selection}}",
    ),
    "Manual capture does not rewrite the saved template",
  );
  await popup.close();

  const selection = "context snapshot {{send.id}}\nnext line";
  await worker.evaluate(
    async ({ tab, templateId, selection }) => {
      await globalThis.hookyE2E.handleContextMenuClick(
        { menuItemId: `hooky-${templateId}`, selectionText: selection },
        tab,
      );
    },
    { tab, templateId: template.id, selection },
  );
  received = requests.at(-1);
  assert(
    received.body.notes === selection,
    "Context-menu sends preserve the event selection snapshot and literal send.id text",
  );
  const mainWorldIsolation = await article.evaluate(
    (sendId) => ({
      noPredictableId: document.getElementById("__hooky_send_feedback") === null,
      noOpenShadowRoot: [...document.documentElement.children].every(
        (el) => el.shadowRoot === null,
      ),
      noSendIdLeak: !document.documentElement.outerHTML.includes(sendId),
    }),
    result.id,
  );
  assert(
    mainWorldIsolation.noPredictableId &&
      mainWorldIsolation.noOpenShadowRoot &&
      mainWorldIsolation.noSendIdLeak,
    "Host page cannot access closed shadow root or read sendId from Light DOM",
  );
  const isolatedFeedback = await worker.evaluate(async (tabId) => {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const state = globalThis[Symbol.for("hooky.pageFeedback")];
        if (!state?.root) return null;
        const root = state.root;
        const icons = [...root.querySelectorAll(".state-icon svg")];
        const button = root.querySelector(".view");
        const allowed = ["11px", "12px", "13px", "14px", "15px", "18px", "24px"];
        const violations = [...root.querySelectorAll("*")]
          .filter(
            (el) =>
              el.namespaceURI === "http://www.w3.org/1999/xhtml" &&
              !el.matches("script, style, template") &&
              [...el.childNodes].some(
                (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
              ),
          )
          .flatMap((el) => {
            const size = getComputedStyle(el).fontSize;
            return allowed.includes(size) ? [] : [{ element: el.tagName, size }];
          });
        const beforeDismiss = state.mount.isConnected;
        root.querySelector(".close").click();
        const stillConnectedAfterUntrustedClose = state.mount.isConnected;
        return {
          text: root.textContent,
          visibleIcon: icons
            .filter((el) => getComputedStyle(el).display !== "none")
            .map((el) => el.dataset.lucide)
            .join(),
          strokeOk: icons.every((el) => getComputedStyle(el).strokeWidth === "2px"),
          buttonSize: getComputedStyle(button).fontSize,
          buttonTransform: getComputedStyle(button).textTransform,
          buttonHasIcon: !!button.querySelector("svg[data-lucide]"),
          untrustedCloseIgnored: beforeDismiss && stillConnectedAfterUntrustedClose,
          violations,
        };
      },
    });
    return res?.result || null;
  }, tab.id);
  assert(
    isolatedFeedback?.text.includes("business success rule") &&
      !isolatedFeedback.text.includes(selection) &&
      !isolatedFeedback.text.includes("server-only receipt") &&
      !isolatedFeedback.text.includes("e2e-secret"),
    "Real page feedback is visible and carries no capture, credential or receipt contents",
  );
  assert(
    isolatedFeedback?.visibleIcon === "circle-check" && isolatedFeedback.strokeOk,
    "Page feedback shows one complete official Lucide status icon",
  );
  assert(
    isolatedFeedback?.buttonSize === "13px" &&
      isolatedFeedback.buttonTransform === "none" &&
      isolatedFeedback.buttonHasIcon,
    "Page feedback action uses 13px Basalt compact text and its Lucide icon",
  );
  assert(
    isolatedFeedback?.violations.length === 0,
    `Page feedback: Only canonical Basalt sizes inside the closed shadow root (${JSON.stringify(isolatedFeedback?.violations)})`,
  );
  assert(
    isolatedFeedback?.untrustedCloseIgnored === true,
    "Page feedback ignores untrusted synthetic close clicks (event.isTrusted)",
  );
  assert(
    await worker.evaluate(
      async (tabId) => (await chrome.action.getBadgeText({ tabId })) === "✓",
      tab.id,
    ),
    "Chrome retains the tab's success badge",
  );

  await worker.evaluate(
    async ({ templateId }) => {
      const { hooky } = await chrome.storage.local.get("hooky");
      hooky.quickSendRules = [
        {
          id: "capture-rule",
          field: "url",
          operator: "contains",
          value: "127.0.0.1",
          templateId,
          enabled: true,
        },
      ];
      await chrome.storage.local.set({ hooky });
    },
    { templateId: template.id },
  );
  await article.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("selection"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await worker.evaluate(async (tab) => {
    await globalThis.hookyE2E.handleQuickSend(tab);
  }, tab);
  assert(
    requests.at(-1).body.notes === "quick capture {{page.title}}",
    "Quick Send extracts the real selection without recursively resolving it",
  );
  const quickCount = requests.length;
  await worker.evaluate(async (tab) => {
    await globalThis.hookyE2E.handleQuickSend(tab);
  }, tab);
  assert(requests.length === quickCount, "Quick Send uses the same completed duplicate guard");
  await article.evaluate(() => getSelection().removeAllRanges());

  const panel = await browser.newPage();
  await panel.goto(`${extension}src/popup/popup.html?view=last`);
  await panel.waitForFunction(() => !document.getElementById("send-anyway").disabled);
  assert(
    requests.length === quickCount,
    "Opening the result panel never evaluates the matching Quick Send rule",
  );
  await panel.click("#send-anyway");
  await panel.waitForFunction(
    () =>
      !document.getElementById("send-btn").disabled &&
      document.getElementById("duplicate-actions").hidden &&
      !document.getElementById("last-result-status").textContent.includes("Sending"),
  );
  assert(
    requests.length === quickCount + 1 &&
      requests.at(-1).body.notes === "quick capture {{page.title}}",
    "A context result can repeat its held capture even after page selection is cleared",
  );

  const sendCase = (route, response, method = "POST") =>
    panel.evaluate(
      async ({ template, origin, tab, route, response, method }) =>
        chrome.runtime.sendMessage({
          type: "EXECUTE_WEBHOOK",
          tab,
          context: { page: { selection: route } },
          config: { ...template, url: origin + route, duplicateWindow: 0, response, method },
        }),
      { template, origin, tab, route, response, method },
    );
  result = await sendCase("/business-failure", template.response);
  assert(
    result.status === 200 && result.httpOk && !result.ok && result.error === "businessRejected",
    "A 200 response can fail an explicitly configured business rule",
  );
  result = await sendCase("/accepted", { enabled: true });
  assert(
    result.status === 202 && result.state === "success",
    "HTTP 202 remains acceptance without claiming durable storage",
  );
  result = await sendCase("/empty", { enabled: true });
  assert(
    result.status === 204 && result.ok && result.receipt.note === "responseEmpty",
    "A native empty 204 response succeeds without a receipt body",
  );
  result = await sendCase("/large", { enabled: true });
  assert(
    result.ok &&
      result.receipt.note === "responseTruncated" &&
      Buffer.byteLength(result.receipt.text) === 8192,
    "Native streaming truncates retained receipt bytes at 8 KiB",
  );
  const started = Date.now();
  result = await sendCase("/slow", { enabled: true });
  assert(
    result.ok && result.receipt.note === "responseUnavailable" && Date.now() - started < 5500,
    "Native slow-body reading stops near three seconds and preserves HTTP success",
  );
  result = await sendCase("/late-receipt", {
    enabled: true,
    successPath: "saved",
    successValue: "true",
  });
  assert(
    result.status === 200 && result.httpOk && result.ok && result.business === "matched",
    "Late HTTP headers leave a full receipt budget for native business confirmation beyond 20 seconds",
  );
  result = await sendCase("/redirect", { enabled: false });
  assert(
    result.state === "unknown" && !requests.some((request) => request.url === "/redirect-target"),
    "Custom credentials never reach a redirect destination",
  );

  for (const method of ["GET", "DELETE"]) {
    result = await sendCase("/capture#view?ignored", { enabled: false }, method);
    const sentUrl = new URL(requests.at(-1).url, origin);
    assert(
      sentUrl.searchParams.get("request_id") === result.id &&
        sentUrl.searchParams.get("notes") === "/capture#view?ignored" &&
        !sentUrl.hash,
      `${method} sends UUID and literal query values ahead of URL fragments`,
    );
  }

  const beforeAttack = requests.length;
  const rejected = await worker.evaluate(
    async ({ tabId, config }) => {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId },
        func: async (config) =>
          chrome.runtime.sendMessage({ type: "EXECUTE_WEBHOOK", config, context: {} }),
        args: [config],
      });
      return result.result;
    },
    { tabId: tab.id, config: template },
  );
  assert(
    rejected.error === "requestFailed" && requests.length === beforeAttack,
    "An injected page context cannot call the privileged send message",
  );
  await panel.close();
  await article.close();
}

module.exports = { runCaptureScenarios };
