(() => {
  try {
    const mode = localStorage.getItem("hooky-theme");
    if (mode !== "light" && mode !== "dark") return;
    document.documentElement.setAttribute("data-theme", mode);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute("content", mode);
  } catch {
    /* Ignore unavailable localStorage before first paint. */
  }
})();
