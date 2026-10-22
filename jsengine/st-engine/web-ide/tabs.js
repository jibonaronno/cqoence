// Editor tabs (ST Editor / Ladder). Shows one main view at a time, remembers
// the choice and announces it with an "ide:tab" event ({ detail: name }).
// The toolbar, console and status bar are shared by every tab.
"use strict";

(function () {
  const KEY = "st-ide.tab";

  function remember(name) {
    try {
      if (name === undefined) return localStorage.getItem(KEY);
      localStorage.setItem(KEY, name);
    } catch (_error) {
      return null;
    }
    return null;
  }

  window.addEventListener("DOMContentLoaded", () => {
    const strip = document.getElementById("tabs");
    if (!strip) return;
    const tabs = Array.from(strip.querySelectorAll("[data-tab]"));

    function select(name) {
      for (const tab of tabs) {
        const on = tab.dataset.tab === name;
        tab.setAttribute("aria-selected", String(on));
        tab.tabIndex = on ? 0 : -1;
        document.getElementById(tab.getAttribute("aria-controls")).hidden = !on;
      }
      document.body.dataset.tab = name;
      remember(name);
      window.dispatchEvent(new CustomEvent("ide:tab", { detail: name }));
    }

    tabs.forEach((tab, i) => {
      tab.addEventListener("click", () => select(tab.dataset.tab));
      tab.addEventListener("keydown", event => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        const next = tabs[(i + step + tabs.length) % tabs.length];
        next.focus();
        select(next.dataset.tab);
      });
    });

    const saved = remember();
    select(tabs.some(t => t.dataset.tab === saved) ? saved : tabs[0].dataset.tab);
  });
})();
