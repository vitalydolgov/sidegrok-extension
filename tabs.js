// Bot tabs in the bottom strip. A tab is only a marker: Grok keeps each
// bot's thread, and /bot/<id> resumes it, so a chip just navigates there.
// The first visit opens a tab, the chip's close button drops it, and the
// set persists in browser.storage.local so the strip survives the sidebar
// document being destroyed. The active chip is whichever bot the URL is on;
// it is never stored.

var mountTabs;
var unmountTabs;

(function () {
  const ROSTER_KEY = "sidegrok-roster";

  let strip = null;
  let host = null;
  let style = null;
  let timer = 0;
  let known = false;
  let order = [];
  let urls = {};
  let names = {};
  let rosterNames = {};
  let lastPath = "";
  let lastSignature = "";
  // A closed tab whose bot page is still on screen. The auto-open rule
  // must not resurrect it while the leave is catching up.
  let suppressed = "";

  function currentBotId() {
    const match = /^\/bot\/([^/?#]+)/i.exec(location.pathname);
    if (!match) {
      return "";
    }
    try {
      return decodeURIComponent(match[1]);
    } catch (error) {
      return match[1];
    }
  }

  function sidebarMarked() {
    return document.documentElement.dataset.sidegrok === "sidebar";
  }

  // The strip needs bot names. The picker caches the roster in sessionStorage;
  // it arrives as JSON because an Xray wrapper of the array looks empty.
  let rosterRaw = "";

  function readRosterNames() {
    let raw = "";
    try {
      raw = sessionStorage.getItem(ROSTER_KEY) || "";
    } catch (error) {
      return;
    }
    if (raw === rosterRaw) {
      return;
    }
    rosterRaw = raw;
    let parsed = null;
    try {
      parsed = JSON.parse(raw || "null");
    } catch (error) {
      return;
    }
    if (!parsed || typeof parsed !== "object") {
      return;
    }
    const bots = Array.isArray(parsed.bots) ? parsed.bots : parsed;
    if (!Array.isArray(bots)) {
      return;
    }
    const next = {};
    for (const bot of bots) {
      if (bot && typeof bot.id === "string" && typeof bot.name === "string") {
        next[bot.id] = bot.name;
      }
    }
    rosterNames = next;
  }

  function nameOf(id) {
    if (typeof names[id] === "string" && names[id]) {
      return names[id];
    }
    return rosterNames[id] || "…";
  }

  function idRows(value) {
    if (!Array.isArray(value)) {
      return [];
    }
    const ids = [];
    const seen = new Set();
    for (const id of value) {
      if (typeof id !== "string" || !id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      ids.push(id);
    }
    return ids;
  }

  function acceptTabs(value) {
    if (!value || typeof value !== "object") {
      return;
    }
    order = idRows(value.order);
    urls = {};
    names = {};
    for (const id of order) {
      if (value.urls && typeof value.urls[id] === "string") {
        urls[id] = value.urls[id];
      }
      if (value.names && typeof value.names[id] === "string") {
        names[id] = value.names[id];
      }
    }
  }

  function saveTabs() {
    browser.storage.local
      .set({ [TABS_KEY]: { order: order, urls: urls, names: names } })
      .catch(function () {});
  }

  // Closing the chip of the bot on screen would strand its thread without a
  // tab, and the next tick would add the chip right back. Leave instead: to
  // the neighbouring tab, or the home page when it was the last one.
  function closeTab(id) {
    const at = order.indexOf(id);
    const left = at > 0 ? order[at - 1] : "";
    const right = at >= 0 && at + 1 < order.length ? order[at + 1] : "";
    const next = left || right || "";
    order = order.filter(function (kept) {
      return kept !== id;
    });
    delete urls[id];
    delete names[id];
    saveTabs();
    if (id === currentBotId()) {
      suppressed = id;
      if (next) {
        window.postMessage({ source: "sidegrok-open-bot", id: next }, location.origin);
      } else {
        window.postMessage({ source: "sidegrok-open-home" }, location.origin);
      }
    }
    render(currentBotId());
  }

  // A tab opens on the first visit. The saved URL is where that bot was last
  // seen; the thread itself is Grok's, so a plain /bot/<id> push resumes it.
  function trackPath() {
    if (!known || !strip) {
      return;
    }
    readRosterNames();
    const path = location.pathname + location.search;
    const id = currentBotId();
    if (id !== suppressed) {
      suppressed = "";
      if (id && sidebarMarked() && (path !== lastPath || !order.includes(id))) {
        lastPath = path;
        if (!order.includes(id)) {
          order.push(id);
        }
        urls[id] = location.origin + path;
        if (rosterNames[id]) {
          names[id] = rosterNames[id];
        }
        saveTabs();
      }
    }
    render(id);
  }

  function signatureOf(active) {
    return (
      active +
      "\n" +
      order
        .map(function (id) {
          return id + "\0" + nameOf(id) + "\0" + (urls[id] || "");
        })
        .join("\n")
    );
  }

  function render(active) {
    if (!strip) {
      return;
    }
    const signature = signatureOf(active);
    if (signature === lastSignature) {
      return;
    }
    lastSignature = signature;
    strip.replaceChildren();
    for (const id of order) {
      strip.appendChild(chip(id, id === active));
    }
    const current = strip.querySelector('[data-active="true"]');
    if (current) {
      current.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  function chip(id, active) {
    const name = nameOf(id);
    const box = document.createElement("div");
    box.className = "chip";
    box.dataset.id = id;
    box.dataset.active = active ? "true" : "false";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "open";
    open.title = name;
    open.setAttribute("aria-label", "Open " + name);
    const label = document.createElement("span");
    label.className = "name";
    label.textContent = name;
    open.appendChild(label);
    // The same message the picker sends. navigate.js moves the page.
    open.addEventListener("click", function () {
      if (currentBotId() !== id) {
        window.postMessage({ source: "sidegrok-open-bot", id: id }, location.origin);
      }
    });
    const close = document.createElement("button");
    close.type = "button";
    close.className = "close";
    close.title = "Close tab";
    close.setAttribute("aria-label", "Close " + name);
    close.textContent = "×";
    close.addEventListener("click", function () {
      closeTab(id);
    });
    box.append(open, close);
    return box;
  }

  // The strip lives in a closed shadow root, so tests and the console ask
  // for its state over postMessage, the way the rest of this extension talks.
  function onMessage(event) {
    if (event.origin !== location.origin || !event.data) {
      return;
    }
    if (event.data.source === "sidegrok-tabs-query") {
      window.postMessage(
        {
          source: "sidegrok-tabs-state",
          payload: JSON.stringify({
            order: order,
            urls: urls,
            names: names,
            active: currentBotId(),
          }),
        },
        location.origin
      );
    }
  }

  function onStorageChanged(changes, area) {
    if (area !== "local" || !Object.hasOwn(changes, TABS_KEY)) {
      return;
    }
    acceptTabs(changes[TABS_KEY].newValue);
    render(currentBotId());
  }

  mountTabs = function (shadow) {
    const bar = shadow && shadow.querySelector(".bar");
    if (!bar || strip) {
      return;
    }
    host = shadow.host;
    const sheet = document.createElement("style");
    sheet.className = "tabs";
    sheet.textContent = [
      ".tabs {",
      "  flex: 0 1 auto;",
      "  min-width: 0;",
      "  align-self: stretch;",
      "  display: flex;",
      "  align-items: center;",
      "  gap: 4px;",
      "  overflow-x: auto;",
      "  overflow-y: hidden;",
      "  scrollbar-width: none;",
      "}",
      ".chip {",
      "  flex: 0 0 auto;",
      "  display: flex;",
      "  align-items: center;",
      "  height: 28px;",
      "  border-radius: 6px;",
      "  background: transparent;",
      "}",
      ".chip:hover, .chip[data-active='true'] { background: var(--hover-background); }",
      ".chip button {",
      "  font: inherit;",
      "  color: inherit;",
      "  cursor: pointer;",
      "  background: transparent;",
      "  border: 0;",
      "  outline: 0;",
      "  height: 100%;",
      "  display: flex;",
      "  align-items: center;",
      "}",
      ".chip .open {",
      "  padding: 0 4px 0 8px;",
      "  max-width: 140px;",
      "}",
      ".chip .name {",
      "  min-width: 0;",
      "  overflow: hidden;",
      "  text-overflow: ellipsis;",
      "  white-space: nowrap;",
      "}",
      ".chip[data-active='true'] .name { font-weight: 600; }",
      ".chip .close {",
      "  padding: 0 6px 0 2px;",
      "  color: var(--muted-text);",
      "  font-size: 14px;",
      "  line-height: 1;",
      "}",
    ].join("\n");
    const row = document.createElement("div");
    row.className = "tabs";
    row.setAttribute("role", "tablist");
    const picker = bar.querySelector(".slot");
    if (picker) {
      bar.insertBefore(row, picker);
    } else {
      bar.insertBefore(row, bar.firstChild);
    }
    shadow.appendChild(sheet);
    strip = row;
    style = sheet;
    window.addEventListener("message", onMessage);
    browser.storage.onChanged.addListener(onStorageChanged);
    browser.storage.local
      .get(TABS_KEY)
      .then(
        function (stored) {
          acceptTabs(stored[TABS_KEY]);
        },
        function () {}
      )
      .finally(function () {
        known = true;
        trackPath();
      });
    readRosterNames();
    timer = setInterval(trackPath, 250);
  };

  unmountTabs = function () {
    if (timer) {
      clearInterval(timer);
      timer = 0;
    }
    window.removeEventListener("message", onMessage);
    browser.storage.onChanged.removeListener(onStorageChanged);
    known = false;
    lastPath = "";
    lastSignature = "";
    suppressed = "";
    if (strip) {
      strip.remove();
      strip = null;
    }
    if (style) {
      style.remove();
      style = null;
    }
    host = null;
  };
})();
