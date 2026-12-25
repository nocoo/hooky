import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const l1 = Math.max(luminance(a), luminance(b));
  const l2 = Math.min(luminance(a), luminance(b));
  return (l1 + 0.05) / (l2 + 0.05);
}

describe("v2.4.1 audit regression guards", () => {
  const uiCss = readFileSync("src/ui.css", "utf8");
  const optionsCss = readFileSync("src/options/options.css", "utf8");
  const popupCss = readFileSync("src/popup/popup.css", "utf8");
  const feedbackJs = readFileSync("src/feedback.js", "utf8");
  const optionsHtml = readFileSync("src/options/options.html", "utf8");
  const popupHtml = readFileSync("src/popup/popup.html", "utf8");

  it("maintains WCAG contrast on dark select chevrons, danger hover, disabled sidebar items, and dark checkboxes", () => {
    // NEW-P1-3: dark select chevron >= 3:1 against both #202020 and #272727
    const chevrons = [...uiCss.matchAll(/url\("data:image\/svg\+xml,([^"]+)"\)/g)].map(
      ([, raw]) => decodeURIComponent(raw).match(/stroke="(#[0-9a-fA-F]{6})"/)?.[1],
    );
    const darkChevron = chevrons.find(
      (hex) => hex && contrast(hex, "#202020") >= 3 && contrast(hex, "#272727") >= 3,
    );
    expect(darkChevron).toBeTruthy();

    // NEW-P1-4: solid danger hover must not lighten toward --basalt-background in light mode
    expect(uiCss).not.toMatch(/--basalt-danger-solid-hover:[^;]*var\(--basalt-background\)/);
    expect(uiCss).not.toMatch(/--basalt-primary-hover:[^;]*var\(--basalt-background\)/);

    // NEW-P1-5: clickable disabled rule item must not dim text with opacity
    expect(optionsCss).not.toMatch(/\.sidebar-item\.disabled\s*\{[^}]*opacity:/);

    // NEW-P2-3: dark accent-color >= 3:1 against #202020 and #1a1a1a
    const accentMatch = uiCss.match(
      /accent-color:\s*light-dark\(\s*(#[0-9a-fA-F]{6})\s*,\s*(#[0-9a-fA-F]{6})\s*\)/,
    );
    expect(accentMatch).not.toBeNull();
    expect(contrast(accentMatch[1], "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contrast(accentMatch[2], "#202020")).toBeGreaterThanOrEqual(3);
    expect(contrast(accentMatch[2], "#1a1a1a")).toBeGreaterThanOrEqual(3);
  });

  it("enforces 2px focus rings, Forced Colors borders, RTL logical properties, coarse targets, and reduced-motion discipline", () => {
    // NEW-P2-5: 2px focus-visible and Forced Colors borders on .btn-remove and shadow .close
    expect(uiCss).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--basalt-ring\)/);
    expect(feedbackJs).toMatch(/button:focus-visible\{outline:2px solid var\(--primary\)/);
    expect(feedbackJs).toMatch(
      /forced-colors:active\)\{[\s\S]*button,\.close\{border:1px solid ButtonBorder/,
    );
    expect(uiCss).toMatch(/forced-colors: active\)\s*\{[\s\S]*\.btn-remove/);

    // NEW-P2-4: RTL select chevron & zero asymmetric physical margin/padding in options.css
    expect(uiCss).toMatch(/select:dir\(rtl\)\s*\{[^}]*background-position:\s*left/);
    expect(optionsCss).not.toMatch(/margin:\s*var\(--basalt-space-sm\)\s+0\s+0\s+1rem/);
    expect(optionsCss).not.toMatch(/padding:\s*0\s+0\s+0\s+var\(--basalt-space-lg\)/);
    expect(optionsCss).not.toMatch(
      /padding:\s*var\(--basalt-space-lg\)\s+var\(--basalt-space-lg\)\s+var\(--basalt-space-lg\)\s+0/,
    );

    // NEW-P2-2: disclosure/chevron/accordion transforms stay inside prefers-reduced-motion: no-preference; spinners slow to 6s under reduce
    expect(popupCss).toMatch(/prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*6s/);
    expect(optionsCss).toMatch(/prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*6s/);
    expect(feedbackJs).toMatch(/prefers-reduced-motion:reduce\)\{[^}]*6s/);
    const beforeNoPrefPopup = popupCss.split("prefers-reduced-motion: no-preference")[0];
    expect(beforeNoPrefPopup).not.toMatch(/\.disclosure-icon\s*\{[^}]*transition:/);
    const beforeNoPrefOptions = optionsCss.split("prefers-reduced-motion: no-preference")[0];
    expect(beforeNoPrefOptions).not.toMatch(/\.nav-chevron\s*\{[^}]*transition:/);
    expect(beforeNoPrefOptions).not.toMatch(/\.sidebar-panel-content\s*\{[^}]*transition:/);
    expect(beforeNoPrefOptions).not.toMatch(/\.advanced-chevron\s*\{[^}]*transition:/);

    // P1-17: coarse pointer rules in ui.css, options.css, popup.css, and feedback.js
    expect(uiCss).toMatch(/@media \(pointer: coarse\)/);
    expect(optionsCss).toMatch(/@media \(pointer: coarse\)\s*\{[\s\S]*min-inline-size:/);
    expect(popupCss).toMatch(/@media \(pointer: coarse\)/);
    expect(feedbackJs).toMatch(/@media \(pointer:coarse\)/);

    // P2-1: dialog::backdrop transition
    expect(uiCss).toMatch(/\.basalt-dialog::backdrop/);
    expect(uiCss).toMatch(/\.basalt-dialog\[open\]::backdrop/);
  });

  it("keeps distinct Add button labels, accessible rule checkbox, popover region, popup form, and 10-locale parity", () => {
    const locales = readdirSync("_locales").sort();
    expect(locales).toHaveLength(10);
    const enKeys = Object.keys(
      JSON.parse(readFileSync("_locales/en/messages.json", "utf8")),
    ).sort();
    for (const required of [
      "addParamLabel",
      "addHeaderLabel",
      "headerKeyPlaceholder",
      "headerValuePlaceholder",
    ]) {
      expect(enKeys).toContain(required);
    }
    for (const locale of locales) {
      const keys = Object.keys(
        JSON.parse(readFileSync(`_locales/${locale}/messages.json`, "utf8")),
      ).sort();
      expect(keys, locale).toEqual(enKeys);
    }

    expect(optionsHtml).toMatch(/id="add-param"[^>]*data-i18n-aria-label="addParamLabel"/);
    expect(optionsHtml).toMatch(/id="add-header"[^>]*data-i18n-aria-label="addHeaderLabel"/);
    expect(optionsHtml).toMatch(/id="settings-feedback"[^>]*role="region"/);
    expect(optionsHtml).toMatch(/id="http-headers-warning"[^>]*role="note"/);
    expect(optionsHtml).toMatch(/<label class="check-label"[^>]*for="rule-enabled"/);

    const popupDoc = new DOMParser().parseFromString(popupHtml, "text/html");
    expect(popupDoc.getElementById("popup-form")?.tagName).toBe("FORM");
    const sendBtn = popupDoc.getElementById("send-btn");
    expect(sendBtn?.getAttribute("type")).toBe("submit");
    expect(sendBtn?.getAttribute("form")).toBe("popup-form");
    expect(popupDoc.getElementById("last-result-full-name")).not.toBeNull();
  });

  it("keeps CWS listing copy, privacy policy, and materials scripts aligned with v2.4.x", () => {
    const copy = JSON.parse(readFileSync("materials/source/copy.json", "utf8"));
    const site = JSON.parse(readFileSync("materials/source/site.json", "utf8"));
    const assetDesc = readFileSync("assets/description-en.txt", "utf8");
    const cwsDoc = readFileSync("CHROMEWEBSTORE.md", "utf8");
    const privacy = readFileSync("PRIVACY.md", "utf8");
    const captureScript = readFileSync("scripts/materials/capture-hooky.cjs", "utf8");
    const buildPy = readFileSync("scripts/materials/build.py", "utf8");

    expect(JSON.stringify(site)).not.toMatch(/does not extract the complete page body/i);
    expect(assetDesc).not.toMatch(
      /does not provide service accounts or full-page text extraction/i,
    );
    expect(copy.description).not.toMatch(/Trusted Types|closed shadow root|service-worker/i);
    expect(copy.release).not.toMatch(/Trusted Types|closed shadow root|service-worker/i);
    expect(cwsDoc).toContain(`(${copy.short.length} / 132 chars)`);
    expect(privacy).toMatch(/localStorage/i);
    expect(captureScript).toContain("?view=last");
    expect(captureScript).not.toContain("#last-response > summary");
    expect(buildPy).toMatch(/\\d\+.*pass/);
  });
});
