async function runPageTextScenarios({ browser, extensionId, port, requests, assert }) {
  const extension = `chrome-extension://${extensionId}/`;
  const origin = `http://127.0.0.1:${port}`;
  const options = await browser.newPage();
  let article;
  let popup;
  try {
    await options.goto(`${extension}src/options/options.html`);
    await options.waitForSelector("#new-template");
    await options.click("#new-template");
    await options.waitForSelector('[data-variable="{{page.text}}"]', { visible: true });
    await options.click('[data-variable="{{page.text}}"]');
    await options.type("#params-list .param-row:last-child .param-key", "text");
    await options.waitForFunction(() =>
      document.getElementById("request-preview").textContent.includes("{{page.text}}"),
    );
    assert(
      await options.$eval("#request-preview", (el) => el.textContent.includes("{{page.text}}")),
      "Page text: Settings insert and preview the new variable without collecting page data",
    );

    const config = {
      id: "fulltext",
      name: "Full text",
      url: `${origin}/hook`,
      method: "POST",
      params: [{ key: "text", value: "{{ page.text }}" }],
    };
    await options.evaluate(async (config) => {
      await chrome.storage.session.clear();
      await chrome.storage.local.set({
        hooky: {
          activeTemplateId: "url",
          templates: [
            { ...config, id: "url", name: "URL", params: [{ key: "url", value: "{{page.url}}" }] },
            config,
          ],
          quickSendRules: [
            {
              id: "fulltext-rule",
              enabled: true,
              field: "url",
              operator: "contains",
              value: "/article",
              templateId: config.id,
            },
          ],
        },
      });
    }, config);
    article = await browser.newPage();
    await article.goto(`${origin}/article`);
    await article.evaluate(() => {
      document.body.innerHTML =
        '<nav>Navigation</nav><main><h1>Full page</h1><p>Literal {{page.title}} and {{send.id}}</p><p hidden>HIDDEN_MARKER</p><script type="application/json">"SCRIPT_MARKER"</script><p id="long"></p></main><footer style="margin-top:2000px">Below-fold footer</footer>';
      document.getElementById("long").textContent = "Rendered text\n".repeat(10000);
      document.getElementById("long").style.whiteSpace = "pre-wrap";
    });
    // biome-ignore lint/performance/useDomNodeTextContent: E2E verifies rendered innerText matches extension capture
    const expected = await article.evaluate(() => document.body.innerText);
    assert(
      expected.length > 100000 &&
        expected.includes("Navigation") &&
        expected.includes("Below-fold footer") &&
        !expected.includes("HIDDEN_MARKER") &&
        !expected.includes("SCRIPT_MARKER"),
      "Page text: Fixture includes long, below-fold text but excludes hidden and script content",
    );
    await article.bringToFront();
    await options.evaluate(() => chrome.runtime.sendMessage({ type: "OPEN_PANEL" }));
    popup = await (
      await browser.waitForTarget((target) => target.url() === `${extension}src/popup/popup.html`)
    ).asPage();
    await popup.waitForSelector("#send-btn:not([hidden])");
    await popup.select("#template-select", "fulltext");
    await popup.waitForFunction(
      () =>
        !document.getElementById("template-select").disabled &&
        document.querySelector(".param-key").textContent === "text",
    );
    assert(
      (await popup.$eval(".param-item textarea", (el) => el.value)) === expected,
      "Page text: Native popup switching captures and previews the complete rendered page",
    );
    await popup.click("#send-btn");
    await popup.waitForFunction(
      () =>
        !document.getElementById("send-btn").disabled &&
        document.getElementById("last-result-id").textContent,
    );
    assert(
      requests.at(-1).body.text === expected,
      "Page text: Popup POST preserves all text, newlines and literal variable syntax",
    );
    await popup.close();
    popup = null;

    const worker = await (
      await browser.waitForTarget(
        (target) => target.type() === "service_worker" && target.url().startsWith(extension),
      )
    ).worker();
    const tab = await worker.evaluate(
      async (url) => (await chrome.tabs.query({ url }))[0],
      `${origin}/article`,
    );
    for (const source of ["context", "quick"]) {
      const before = requests.length;
      await worker.evaluate(
        async ({ tab, source }) => {
          if (source === "context")
            await globalThis.hookyE2E.handleContextMenuClick({ menuItemId: "hooky-fulltext" }, tab);
          else await globalThis.hookyE2E.handleQuickSend(tab);
        },
        { tab, source },
      );
      assert(
        requests.length === before + 1 && requests.at(-1).body.text === expected,
        `Page text: ${source} sends the same complete page without resolving captured variables`,
      );
    }
    assert(
      await options.evaluate(
        async () =>
          !JSON.stringify(await chrome.storage.session.get(null)).includes("Rendered text"),
      ),
      "Page text: Session summaries do not retain the captured body",
    );
  } finally {
    if (popup && !popup.isClosed()) await popup.close();
    if (article) await article.close();
    await options.close();
  }
}

module.exports = { runPageTextScenarios };
