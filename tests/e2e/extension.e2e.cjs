/**
 * E2E test for Hooky Chrome Extension (multi-template version).
 *
 * Launches Chromium with the extension loaded and verifies:
 * 1. Extension loads without errors
 * 2. Options page renders, creates a template, and saves configuration
 * 3. Popup page renders with template dropdown and sends webhook
 */

const puppeteer = require("puppeteer");
const path = require("node:path");
const http = require("node:http");
const fs = require("node:fs/promises");
const os = require("node:os");
const { runCaptureScenarios } = require("./capture.cjs");
const { runPopupLayoutScenarios } = require("./popup-layout.cjs");
const { runPageTextScenarios } = require("./page-text.cjs");

const EXTENSION_PATH = process.env.EXTENSION_PATH || path.resolve(__dirname, "../..");
const TIMEOUT = 15000;

let server;
let webhookReceived = null;
const webhookRequests = [];

/** Start a local HTTP server to receive webhook calls */
function startWebhookServer() {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      // Handle CORS preflight
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        req.headers["access-control-request-headers"] || "Content-Type",
      );
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.url === "/article") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          '<!doctype html><html><head><title>Hooky capture test</title><meta name="description" content="Capture test page"></head><body><h1>Capture test</h1><p id="selection">quick capture {{page.title}}</p></body></html>',
        );
        return;
      }

      const pathname = new URL(req.url, "http://127.0.0.1").pathname;
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        if (
          [
            "/hook",
            "/capture",
            "/business-failure",
            "/accepted",
            "/empty",
            "/large",
            "/slow",
            "/late-receipt",
            "/redirect",
            "/redirect-target",
          ].includes(pathname)
        ) {
          const received = {
            method: req.method,
            url: req.url,
            headers: req.headers,
            body: body ? JSON.parse(body) : null,
          };
          webhookRequests.push(received);
          if (pathname === "/hook") webhookReceived = received;
        }
        if (pathname === "/redirect") {
          res.writeHead(302, { Location: "/redirect-target" });
          res.end();
          return;
        }
        if (pathname === "/empty") {
          res.writeHead(204);
          res.end();
          return;
        }
        if (pathname === "/slow") {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.write("partial receipt");
          const timer = setTimeout(() => res.end(" late"), 6000);
          res.on("close", () => clearTimeout(timer));
          return;
        }
        if (pathname === "/late-receipt") {
          let bodyTimer;
          const headerTimer = setTimeout(() => {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.flushHeaders();
            bodyTimer = setTimeout(() => res.end('{"saved":true}'), 2500);
          }, 18500);
          res.on("close", () => {
            clearTimeout(headerTimer);
            clearTimeout(bodyTimer);
          });
          return;
        }
        if (pathname === "/large") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ data: "x".repeat(10000) }));
          return;
        }
        if (pathname === "/capture" || pathname === "/business-failure") {
          res.writeHead(pathname === "/capture" ? 201 : 200, {
            "Content-Type": "application/json",
          });
          res.end(
            JSON.stringify({
              saved: pathname === "/capture",
              data: {
                id: `receipt-${webhookRequests.length}`,
                message: "<b>server-only receipt</b>",
              },
            }),
          );
          return;
        }
        if (pathname === "/accepted") {
          res.writeHead(202, { "Content-Type": "application/json" });
          res.end('{"accepted":true}');
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      console.log(`  Webhook server listening on port ${port}`);
      resolve(port);
    });
  });
}

function stopWebhookServer() {
  return new Promise((resolve) => {
    if (server) server.close(resolve);
    else resolve();
  });
}

async function runTests() {
  const port = await startWebhookServer();
  let browser;
  let testExtensionPath;
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  PASS: ${message}`);
      passed++;
    } else {
      console.error(`  FAIL: ${message}`);
      failed++;
    }
  }

  try {
    // Static imports are required in MV3 workers. The driver exists only in this temporary copy.
    testExtensionPath = await fs.mkdtemp(path.join(os.tmpdir(), "hooky-e2e-"));
    for (const item of ["src", "_locales", "manifest.json"])
      await fs.cp(path.join(EXTENSION_PATH, item), path.join(testExtensionPath, item), {
        recursive: true,
      });
    const manifest = JSON.parse(
      await fs.readFile(path.join(testExtensionPath, "manifest.json"), "utf8"),
    );
    manifest.background.service_worker = "e2e-background.js";
    await fs.writeFile(path.join(testExtensionPath, "manifest.json"), JSON.stringify(manifest));
    await fs.writeFile(
      path.join(testExtensionPath, "e2e-background.js"),
      [
        'import "./src/background.js";',
        'import { handleQuickSend } from "./src/quicksend.js";',
        'import { handleContextMenuClick } from "./src/contextmenu.js";',
        "globalThis.hookyE2E = { handleQuickSend, handleContextMenuClick };",
      ].join("\n"),
    );
    console.log("\nLaunching browser with extension...");
    browser = await puppeteer.launch({
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      headless: true,
      defaultViewport: null,
      pipe: true,
      enableExtensions: true,
      args: [
        "--enable-unsafe-extension-debugging",
        "--lang=en-US",
        "--no-first-run",
        "--disable-default-apps",
        ...(process.env.CI
          ? ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
          : []),
      ],
    });

    const { id: extensionId } = await browser.installExtension(testExtensionPath);
    console.log(`  Extension ID: ${extensionId}`);
    assert(!!extensionId, "Extension loaded successfully");
    console.log(`  Browser: ${await browser.version()}`);

    // --- Test Options Page ---
    console.log("\nTesting Options page...");
    const optionsPage = await browser.newPage();
    await optionsPage.setViewport({ width: 800, height: 600 });
    await optionsPage.goto(`chrome-extension://${extensionId}/src/options/options.html`, {
      waitUntil: "domcontentloaded",
      timeout: TIMEOUT,
    });
    await new Promise((r) => setTimeout(r, 500)); // Wait for migration + render

    // Initially: empty state (no templates)
    const emptyVisible = await optionsPage.$eval(
      "#editor-empty",
      (el) => getComputedStyle(el).display !== "none",
    );
    assert(emptyVisible, "Options page: Empty state shown initially");

    // Template list should be empty
    const templateListEl = await optionsPage.$("#template-list");
    assert(!!templateListEl, "Options page: Template list exists");

    // Click "New" to create a template
    await optionsPage.click("#new-template");
    await new Promise((r) => setTimeout(r, 500)); // Wait for creation + re-render

    // Editor form should now be visible
    const formVisible = await optionsPage.$eval("#editor-form", (el) => !el.hidden);
    assert(formVisible, "Options page: Editor form visible after creating template");
    assert(
      await optionsPage.$eval("html", (el) => el.lang.toLowerCase().startsWith("en")),
      "Options page: Document lang reflects active Chrome UI locale",
    );
    assert(
      await optionsPage.$$eval(".sidebar-nav-btn > svg", (icons) =>
        icons.every((el) => getComputedStyle(el).strokeWidth === "2px" && el.dataset.lucide),
      ),
      "Options: Navigation uses complete official Lucide icons",
    );

    // Template list should have one item (plus the "+ New Webhook" action item)
    const listItems = await optionsPage.$$("#template-list li:not(.new-item)");
    assert(listItems.length === 1, "Options page: Template list has one entry");

    // Verify elements exist in editor
    const urlInput = await optionsPage.$("#webhook-url");
    assert(!!urlInput, "Options page: URL input exists");

    const methodSelect = await optionsPage.$("#http-method");
    assert(!!methodSelect, "Options page: Method select exists");

    const addParamBtn = await optionsPage.$("#add-param");
    assert(!!addParamBtn, "Options page: Add param button exists");

    // Fill in template name
    const nameInput = await optionsPage.$("#template-name");
    await nameInput.evaluate((input) => input.select());
    await nameInput.type("E2E Test Hook");

    // Fill in URL
    await optionsPage.type("#webhook-url", `http://127.0.0.1:${port}/hook`);
    await optionsPage.select("#http-method", "POST");

    // Add a parameter
    await optionsPage.click("#add-param");
    await optionsPage.waitForSelector(".param-row");
    const paramRows = await optionsPage.$$(".param-row");
    assert(paramRows.length === 1, "Options page: Param row added");

    // Fill key-value
    await optionsPage.type(".param-row .param-key", "source");
    await optionsPage.type(".param-row .param-value", "hooky-e2e");

    // Save
    await optionsPage.click("#save");
    await new Promise((r) => setTimeout(r, 500)); // Wait for save

    // Status shows "Saved!" (the status element gets a visible class)
    const statusText = await optionsPage.$eval("#status", (el) => el.textContent);
    assert(statusText === "Saved!", "Options page: Config saved successfully");

    await optionsPage.close();

    // --- Test Popup Page ---
    console.log("\nTesting Popup page...");
    const popupPage = await browser.newPage();
    await popupPage.setViewport({ width: 800, height: 600 });
    await popupPage.goto(`chrome-extension://${extensionId}/src/popup/popup.html`, {
      waitUntil: "domcontentloaded",
      timeout: TIMEOUT,
    });

    await new Promise((r) => setTimeout(r, 500)); // Wait for config load

    // Webhook panel should be visible (templates exist now)
    const panelVisible = await popupPage.$eval("#webhook-panel", (el) => !el.hidden);
    assert(panelVisible, "Popup: Webhook panel is visible");

    // Template dropdown should exist and have one option
    const selectOptions = await popupPage.$$eval("#template-select option", (opts) =>
      opts.map((o) => o.textContent),
    );
    assert(selectOptions.length === 1, "Popup: Template select has one option");
    assert(selectOptions[0] === "E2E Test Hook", "Popup: Template select shows correct name");

    // Method badge
    const methodText = await popupPage.$eval("#method-badge", (el) => el.textContent);
    assert(methodText === "POST", "Popup: Method badge shows POST");

    // URL display
    const urlText = await popupPage.$eval("#url-display", (el) => el.textContent);
    assert(urlText.includes(`127.0.0.1:${port}`), "Popup: URL display shows webhook URL");

    // Click send
    await popupPage.click("#send-btn");
    await new Promise((r) => setTimeout(r, 1000)); // Wait for request

    // Verify webhook was received
    assert(webhookReceived !== null, "Webhook: Request received by server");
    assert(webhookReceived?.method === "POST", "Webhook: Method is POST");
    assert(webhookReceived?.body?.source === "hooky-e2e", "Webhook: Body contains correct param");

    assert(
      await popupPage.$eval("#last-result", (el) => !el.hidden && el.dataset.state === "success"),
      "Popup: Persistent success result displayed",
    );
    assert(
      await popupPage.$eval("#toast", (el) => !el.classList.contains("visible")),
      "Popup: Result is not duplicated in a toast",
    );

    await popupPage.close();

    // --- Test Rules UI in Options Page ---
    console.log("\nTesting Quick Send Rules...");
    const rulesPage = await browser.newPage();
    await rulesPage.setViewport({ width: 800, height: 600 });
    await rulesPage.goto(`chrome-extension://${extensionId}/src/options/options.html`, {
      waitUntil: "domcontentloaded",
      timeout: TIMEOUT,
    });
    await new Promise((r) => setTimeout(r, 500));

    // Verify sidebar panels exist
    const panels = await rulesPage.$$(".sidebar-panel");
    assert(panels.length === 3, "Rules: Three sidebar panels exist");

    // Webhooks panel should be active by default
    const webhooksActive = await rulesPage.$eval("#panel-webhooks", (el) =>
      el.classList.contains("active"),
    );
    assert(webhooksActive, "Rules: Webhooks panel is active by default");

    // Click Rules nav button to navigate to rules
    await rulesPage.click('[data-panel="panel-rules"]');
    await new Promise((r) => setTimeout(r, 300));

    const rulesActive = await rulesPage.$eval("#panel-rules", (el) =>
      el.classList.contains("active"),
    );
    assert(rulesActive, "Rules: Rules panel is active after click");

    // Webhooks panel should now be inactive
    const webhooksInactive = await rulesPage.$eval(
      "#panel-webhooks",
      (el) => !el.classList.contains("active"),
    );
    assert(webhooksInactive, "Rules: Webhooks panel closed when Rules opened");

    // Rules manager should be visible in right pane
    const rulesManagerVisible = await rulesPage.$eval("#rules-manager", (el) => !el.hidden);
    assert(rulesManagerVisible, "Rules: Rules manager visible in right pane");

    // No rules message should be visible
    const noRulesVisible = await rulesPage.$eval(
      "#no-rules",
      (el) => !el.classList.contains("hidden"),
    );
    assert(noRulesVisible, "Rules: 'No rules' message shown initially");

    // Click + to add a new rule (button is in rules-manager)
    await rulesPage.click("#add-rule");
    await new Promise((r) => setTimeout(r, 500));

    // Rule editor form should be visible
    const ruleFormVisible = await rulesPage.$eval("#rule-editor-form", (el) => !el.hidden);
    assert(ruleFormVisible, "Rules: Rule editor form is visible after adding rule");

    // Rules list should have one item (plus the "+ New Rule" action item)
    const ruleItems = await rulesPage.$$("#rules-list li:not(.new-item)");
    assert(ruleItems.length === 1, "Rules: Rules list has one entry");

    // Fill in rule details
    await rulesPage.select("#rule-field", "url");
    await rulesPage.select("#rule-operator", "contains");
    await rulesPage.type("#rule-value", "github.com");

    // Template dropdown should have the template we created earlier
    const ruleTemplateOptions = await rulesPage.$$eval("#rule-template option", (opts) =>
      opts.map((o) => o.textContent),
    );
    assert(
      ruleTemplateOptions.includes("E2E Test Hook"),
      "Rules: Template dropdown contains 'E2E Test Hook'",
    );

    // Save the rule
    await rulesPage.click("#save");
    await new Promise((r) => setTimeout(r, 500));

    // Status should show saved
    const ruleStatusText = await rulesPage.$eval("#status", (el) => el.textContent);
    assert(ruleStatusText === "Saved!", "Rules: Rule saved successfully");

    // No-rules message should be hidden now
    const noRulesHidden = await rulesPage.$eval("#no-rules", (el) =>
      el.classList.contains("hidden"),
    );
    assert(noRulesHidden, "Rules: 'No rules' message hidden after adding rule");

    // Delete the rule (should not show confirmation dialog)
    await rulesPage.click("#delete-template");
    await new Promise((r) => setTimeout(r, 500));

    // After delete, should return to rules-list mode (rules manager visible)
    const rulesManagerAfterDelete = await rulesPage.$eval("#rules-manager", (el) => !el.hidden);
    assert(rulesManagerAfterDelete, "Rules: Rules manager visible after delete");

    // Rules list should be empty (only the "+ New Rule" action item remains)
    const ruleItemsAfterDelete = await rulesPage.$$("#rules-list li:not(.new-item)");
    assert(ruleItemsAfterDelete.length === 0, "Rules: Rules list empty after delete");

    // No-rules message should be visible again
    const noRulesVisibleAgain = await rulesPage.$eval(
      "#no-rules",
      (el) => !el.classList.contains("hidden"),
    );
    assert(noRulesVisibleAgain, "Rules: 'No rules' message shown after delete");

    // Switch back to webhooks panel
    await rulesPage.click('[data-panel="panel-webhooks"]');
    await new Promise((r) => setTimeout(r, 300));

    const webhooksActiveAgain = await rulesPage.$eval("#panel-webhooks", (el) =>
      el.classList.contains("active"),
    );
    assert(webhooksActiveAgain, "Rules: Can switch back to Webhooks panel");

    await rulesPage.close();

    console.log("\nTesting capture reliability and optional features...");
    await runCaptureScenarios({ browser, extensionId, port, requests: webhookRequests, assert });
    console.log("\nTesting full-page text capture...");
    await runPageTextScenarios({ browser, extensionId, port, requests: webhookRequests, assert });
    await runPopupLayoutScenarios({ browser, extensionId, assert });
  } catch (err) {
    console.error(`\n  ERROR: ${err.message}`);
    failed++;
  } finally {
    if (browser) await browser.close();
    if (testExtensionPath) await fs.rm(testExtensionPath, { recursive: true, force: true });
    await stopWebhookServer();

    console.log(`\n  Results: ${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

runTests();
