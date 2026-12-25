import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");

const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", {
  url: "http://localhost/",
});
const { window } = dom;

Object.defineProperty(window.document, "visibilityState", {
  value: "visible",
  configurable: true,
});

const DOM_GLOBALS = [
  "window",
  "document",
  "location",
  "navigator",
  "history",
  "localStorage",
  "DOMParser",
  "Document",
  "Element",
  "HTMLElement",
  "SVGElement",
  "Node",
  "Text",
  "Comment",
  "DocumentFragment",
  "Event",
  "CustomEvent",
  "MutationObserver",
  "getComputedStyle",
];

for (const key of DOM_GLOBALS) {
  if (key in window) {
    Object.defineProperty(globalThis, key, {
      value: key === "window" ? window : window[key],
      writable: true,
      configurable: true,
    });
  }
}
