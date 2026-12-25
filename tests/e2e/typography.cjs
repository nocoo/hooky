function typographyViolations(selector = "body") {
  const host = typeof selector === "string" ? document.querySelector(selector) : selector;
  const root = host.shadowRoot || host;
  const allowed = ["11px", "12px", "13px", "14px", "15px", "18px", "24px"];
  return [...root.querySelectorAll("*")]
    .filter((element) => {
      if (
        element.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
        element.matches("script, style, template")
      )
        return false;
      return (
        element.matches("input, textarea, select") ||
        [...element.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
        )
      );
    })
    .flatMap((element) => {
      const size = getComputedStyle(element).fontSize;
      return allowed.includes(size) ? [] : [{ element: element.id || element.tagName, size }];
    });
}

module.exports = { typographyViolations };
