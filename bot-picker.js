// The picker fills the bottom strip. It is not part of grok.com's header.

var mountBotPicker;
var unmountBotPicker;

(function () {
  const ROSTER_KEY = "sidegrok-roster";
  const BOOT_KEY = "sidegrok-restore";

  let choice = null;
  let menu = null;
  let rosterBox = null;
  let filterInput = null;
  let filterEmpty = null;
  let host = null;
  let roster = [];
  let pinned = [];
  let sections = [];
  let rosterKnown = false;
  // Rows the menu was built from. Search filters these, so a roster refresh
  // does not swap the list under an open menu.
  let menuRows = [];
  let query = "";
  let navigating = false;
  let navWatch = 0;

  // Built as elements inside the picker shadow. An image file would not take
  // the shadow's currentColor and background color.
  // Lucide plus. The button only opens the roster menu; the tabs carry names.
  function plusIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("aria-hidden", "true");
    for (const d of ["M12 5v14", "M5 12h14"]) {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    }
    return svg;
  }

  function currentBotId() {
    const match = location.pathname.match(/^\/bot\/([^/?#]+)/i);
    return match ? decodeURIComponent(match[1]) : "";
  }

  // The drawer restores a bot by loading /, then moving to the thread once
  // the roster is ready. Until that move, the path has no bot id. The hash
  // captured at the start of this document is the bot to select once the
  // list exists. The menu can only open once the list does.
  function pendingBotId() {
    const root = document.documentElement;
    if (root && root.dataset.sidegrokRestore) {
      return root.dataset.sidegrokRestore;
    }
    try {
      const stored = sessionStorage.getItem(BOOT_KEY) || "";
      if (!stored) {
        return "";
      }
      const path = location.pathname.replace(/\/+$/, "") || "/";
      return path === "/" ? stored : "";
    } catch (error) {
      return "";
    }
  }

  function activeBotId() {
    return currentBotId() || pendingBotId();
  }

  function closeMenu() {
    if (!menu || menu.hidden) {
      return;
    }
    menu.hidden = true;
    if (choice) {
      choice.setAttribute("aria-expanded", "false");
    }
    // The field sits in the menu. Leaving it focused would keep typing into
    // a hidden box after the menu closes.
    const filterFocused = filterInput && filterInput.matches(":focus");
    if (query || (filterInput && filterInput.value)) {
      query = "";
      if (filterInput) {
        filterInput.value = "";
      }
      presentFilter();
    }
    if (filterFocused) {
      filterInput.blur();
    }
  }

  function stopNavWatch() {
    if (!navWatch) {
      return;
    }
    clearInterval(navWatch);
    navWatch = 0;
  }

  function openBot(id) {
    closeMenu();
    if (!id || id === currentBotId() || navigating) {
      return;
    }
    // The roster is published again while this document is still visible, and
    // the URL can move before the next page paints. Either one would rename the
    // button to a bot that this page has not opened yet.
    navigating = true;
    window.postMessage({ source: "sidegrok-open-bot", id: id }, location.origin);
    stopNavWatch();
    const started = Date.now();
    navWatch = setInterval(function () {
      if (currentBotId() === id || Date.now() - started > 2000) {
        stopNavWatch();
        navigating = false;
        paint();
      }
    }, 40);
  }

  function optionLabel(bot) {
    return bot.hidden ? bot.name + " (hidden)" : bot.name;
  }

  // "Jose" matches "José". Combining marks and case are not part of the query.
  function fold(value) {
    return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  }

  function filterGroups(groups, text) {
    const folded = fold(text || "");
    const ids = [];
    for (const group of groups) {
      for (const bot of group.bots) {
        if (!folded || fold(optionLabel(bot)).includes(folded)) {
          ids.push(bot.id);
        }
      }
    }
    return {
      ids: ids,
      empty: !!folded && !ids.length,
      onlyId: ids.length === 1 ? ids[0] : "",
    };
  }

  function setQuery(value) {
    const next = typeof value === "string" ? value : "";
    if (next === query) {
      return;
    }
    query = next;
    presentFilter();
  }

  function openOnlyMatch() {
    const id = filterGroups(menuRows, query).onlyId;
    if (id) {
      openBot(id);
    }
  }

  // grok.com listens for keys on the page. Outside this closed shadow the
  // target is the host, so the first character moves focus to the composer.
  // This runs at document_start, before that listener.
  function shieldField(event) {
    if (!filterInput || !menu || menu.hidden || !filterInput.matches(":focus")) {
      return false;
    }
    event.stopPropagation();
    return true;
  }

  // Enter ends an IME composition. keyCode 229 is that key while it is still open.
  function composing(event) {
    return event.isComposing || event.keyCode === 229;
  }

  function botRows(value) {
    if (!Array.isArray(value)) {
      return [];
    }
    return value.filter(function (bot) {
      return bot && typeof bot.id === "string" && typeof bot.name === "string";
    });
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

  function sectionRows(value) {
    if (!Array.isArray(value)) {
      return [];
    }
    const rows = [];
    const seen = new Set();
    for (const section of value) {
      if (!section || typeof section.id !== "string") {
        continue;
      }
      const id = section.id.trim();
      if (!id || id === "__agents__" || seen.has(id)) {
        continue;
      }
      seen.add(id);
      rows.push({
        id: id,
        name: typeof section.name === "string" ? section.name : "",
        agentIds: idRows(section.agentIds),
      });
    }
    return rows;
  }

  function readRoster() {
    try {
      const parsed = JSON.parse(sessionStorage.getItem(ROSTER_KEY) || "null");
      if (Array.isArray(parsed)) {
        return { bots: botRows(parsed), pinned: [], sections: [] };
      }
      if (parsed && typeof parsed === "object") {
        return {
          bots: botRows(parsed.bots),
          pinned: idRows(parsed.pinned),
          sections: sectionRows(parsed.sections),
        };
      }
    } catch (error) {}
    return { bots: [], pinned: [], sections: [] };
  }

  function writeRoster() {
    try {
      sessionStorage.setItem(
        ROSTER_KEY,
        JSON.stringify({ bots: roster, pinned: pinned, sections: sections })
      );
    } catch (error) {}
  }

  // Pinned bots are not repeated in their section. Bots left over are Unassigned.
  // With no pins and no named sections the list stays flat.
  function menuGroups() {
    const byId = new Map();
    const order = [];
    for (const bot of roster) {
      if (!bot || typeof bot.id !== "string" || typeof bot.name !== "string" || byId.has(bot.id)) {
        continue;
      }
      byId.set(bot.id, bot);
      order.push(bot);
    }
    const used = new Set();
    function take(ids) {
      const bots = [];
      for (const id of ids) {
        if (used.has(id)) {
          continue;
        }
        const bot = byId.get(id);
        if (!bot) {
          continue;
        }
        used.add(id);
        bots.push(bot);
      }
      return bots;
    }
    const pinnedBots = take(pinned);
    const named = [];
    for (const section of sections) {
      const bots = take(section.agentIds);
      if (!bots.length) {
        continue;
      }
      named.push({ title: section.name.trim() || "Untitled", bots: bots });
    }
    const rest = [];
    for (const bot of order) {
      if (used.has(bot.id)) {
        continue;
      }
      rest.push(bot);
    }
    if (!pinnedBots.length && !named.length) {
      return [{ title: "", bots: rest }];
    }
    const groups = [];
    if (pinnedBots.length) {
      groups.push({ title: "Pinned", bots: pinnedBots });
    }
    for (const group of named) {
      groups.push(group);
    }
    if (rest.length) {
      groups.push({ title: "Unassigned", bots: rest });
    }
    return groups;
  }

  function groupSignature(groups) {
    return groups
      .map(function (group) {
        return (
          group.title +
          "\0" +
          group.bots
            .map(function (bot) {
              return bot.id + "\0" + optionLabel(bot);
            })
            .join("\n")
        );
      })
      .join("\n\n");
  }

  function renderRoster(active) {
    const groups = menuGroups();
    const signature = groupSignature(groups);
    if (menu.dataset.bots === signature && menu.dataset.active === active) {
      return;
    }
    menuRows = groups;
    rosterBox.replaceChildren();
    for (const group of groups) {
      const section = document.createElement("div");
      section.className = "section";
      if (group.title) {
        const heading = document.createElement("div");
        heading.className = "group";
        heading.textContent = group.title;
        section.appendChild(heading);
      }
      for (const bot of group.bots) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.id = bot.id;
        button.textContent = optionLabel(bot);
        button.setAttribute("role", "option");
        if (bot.id === active) {
          button.setAttribute("aria-selected", "true");
        }
        section.appendChild(button);
      }
      rosterBox.appendChild(section);
    }
    menu.dataset.bots = signature;
    menu.dataset.active = active;
  }

  function presentFilter() {
    if (!rosterBox) {
      return;
    }
    const result = filterGroups(menuRows, query);
    const visible = new Set(result.ids);
    const blocks = rosterBox.querySelectorAll(".section");
    for (const section of blocks) {
      let shown = 0;
      const buttons = section.querySelectorAll("button");
      for (const button of buttons) {
        const match = visible.has(button.dataset.id || "");
        button.hidden = !match;
        if (match) {
          shown += 1;
        }
      }
      section.hidden = shown === 0;
    }
    rosterBox.hidden = result.empty;
    if (filterEmpty) {
      filterEmpty.hidden = !result.empty;
    }
  }

  function paint() {
    if (!choice || !menu || !rosterBox) {
      return;
    }
    const active = activeBotId();
    // An empty roster is still loading, or the account has no bots.
    // Either way the menu has nothing to show, so the button stays shut.
    choice.disabled = !roster.length;
    if (!roster.length) {
      query = "";
      if (filterInput) {
        filterInput.value = "";
      }
      menuRows = [];
      rosterBox.replaceChildren();
      rosterBox.hidden = false;
      if (filterEmpty) {
        filterEmpty.hidden = true;
      }
      menu.dataset.bots = "";
      menu.dataset.active = "";
      closeMenu();
      return;
    }
    // A roster refresh must not rebuild the open menu under the search.
    if (!menu.hidden) {
      return;
    }
    renderRoster(active);
    presentFilter();
  }

  function acceptBots(bots, settled, layout) {
    let next = botRows(bots);
    let nextPinned = pinned;
    let nextSections = sections;
    if (!next.length) {
      const cached = roster.length
        ? { bots: roster, pinned: pinned, sections: sections }
        : readRoster();
      if (cached.bots.length) {
        next = cached.bots;
        if (!layout) {
          nextPinned = cached.pinned;
          nextSections = cached.sections;
        }
      } else if (settled) {
        roster = [];
        pinned = [];
        sections = [];
        rosterKnown = true;
        paint();
        return;
      } else {
        paint();
        return;
      }
    } else if (!layout && !rosterKnown) {
      // The first fiber list has no layout. Take groups from the cache
      // before writeRoster replaces it.
      const cached = readRoster();
      nextPinned = cached.pinned;
      nextSections = cached.sections;
    }
    if (layout) {
      nextPinned = idRows(layout.pinned);
      nextSections = sectionRows(layout.sections);
    }
    roster = next;
    pinned = nextPinned;
    sections = nextSections;
    rosterKnown = true;
    writeRoster();
    paint();
  }

  function botsMessage(event) {
    // The page posts this to itself. Comparing event.source to the content-script
    // window fails under Firefox's Xray wrapper, so the origin is the check.
    // The roster travels as a JSON string: an Xray wrapper of the object array
    // reports length 0.
    const root = document.documentElement;
    if (!root || root.dataset.sidegrok !== "sidebar" || event.origin !== location.origin) {
      return null;
    }
    const candidates = [];
    if (event.data) {
      candidates.push(event.data);
    }
    try {
      if (event.data && event.data.wrappedJSObject) {
        candidates.push(event.data.wrappedJSObject);
      }
    } catch (error) {}
    for (const data of candidates) {
      if (!data || data.source !== "sidegrok-bots" || typeof data.payload !== "string") {
        continue;
      }
      try {
        const parsed = JSON.parse(data.payload);
        if (parsed && Array.isArray(parsed.bots)) {
          return parsed;
        }
      } catch (error) {}
    }
    return null;
  }

  mountBotPicker = function (shadow) {
    host = shadow.host;
    const style = document.createElement("style");
    style.textContent = [
      ".bar {",
      "  position: relative;",
      "  box-sizing: border-box;",
      "  height: 100%;",
      "  display: flex;",
      "  align-items: center;",
      "  gap: 4px;",
      "  padding: 0 10px;",
      "  background: var(--background);",
      "  color: var(--text);",
      '  font: 13px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
      "  border-top: 1px solid var(--border);",
      "}",
      "button {",
      "  font: inherit;",
      "  color: inherit;",
      "  cursor: pointer;",
      "}",
      "button.choice:disabled { cursor: default; }",
      ".slot {",
      "  position: relative;",
      "  flex: 0 0 auto;",
      "  align-self: stretch;",
      "  display: flex;",
      "  align-items: center;",
      "}",
      "button.choice {",
      "  width: 28px;",
      "  height: 28px;",
      "  padding: 0;",
      "  display: flex;",
      "  align-items: center;",
      "  justify-content: center;",
      "  background: transparent;",
      "  border: 0;",
      "  outline: 0;",
      "  border-radius: 6px;",
      "}",
      "button.choice svg { width: 16px; height: 16px; display: block; }",
      ".menu {",
      "  position: absolute;",
      "  left: 10px;",
      "  bottom: 100%;",
      "  width: min(200px, calc(100% - 20px));",
      "  box-sizing: border-box;",
      "  display: flex;",
      "  flex-direction: column;",
      "  max-height: min(420px, calc(100dvh - 52px));",
      "  overflow: hidden;",
      "  background: var(--background);",
      "  color: var(--text);",
      '  font: 13px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
      "  border: 1px solid var(--border);",
      "  border-bottom: 0;",
      "  border-radius: 10px 10px 0 0;",
      "}",
      "/* display:flex overrides the hidden attribute, which would leave the search showing. */",
      ".menu[hidden] { display: none !important; }",
      ".roster {",
      "  flex: 1 1 auto;",
      "  min-height: 0;",
      "  display: flex;",
      "  flex-direction: column;",
      "  gap: 6px;",
      "  overflow: auto;",
      "  overscroll-behavior: contain;",
      "  scrollbar-width: thin;",
      "  scrollbar-color: var(--border) transparent;",
      "  padding: 4px;",
      "}",
      ".roster[hidden], .section[hidden], .menu button[hidden], .empty[hidden] {",
      "  display: none;",
      "}",
      ".empty {",
      "  padding: 6px 12px;",
      "  color: var(--muted-text);",
      "}",
      ".filter {",
      "  flex: 0 0 auto;",
      "  box-sizing: border-box;",
      "  width: auto;",
      "  min-width: 0;",
      "  margin: 6px;",
      "  padding: 6px 10px;",
      "  appearance: none;",
      "  background: var(--input-background);",
      "  border: 1px solid var(--input-border);",
      "  border-radius: 10px;",
      "  color: var(--text);",
      "  caret-color: var(--text);",
      "  font: inherit;",
      "  outline: 0;",
      "}",
      ".filter::placeholder { color: var(--muted-text); }",
      ".section {",
      "  display: flex;",
      "  flex-direction: column;",
      "}",
      ".menu .group {",
      "  padding: 6px 8px 2px;",
      "  overflow: hidden;",
      "  font-size: 11px;",
      "  font-weight: 600;",
      "  line-height: 1.2;",
      "  letter-spacing: 0.04em;",
      "  white-space: nowrap;",
      "  text-overflow: ellipsis;",
      "  color: var(--muted-text);",
      "}",
      ".menu button {",
      "  display: block;",
      "  width: 100%;",
      "  padding: 6px 8px;",
      "  overflow: hidden;",
      "  white-space: nowrap;",
      "  text-overflow: ellipsis;",
      "  background: transparent;",
      "  border: 0;",
      "  border-radius: 6px;",
      "  text-align: left;",
      "}",
      ".menu button:hover, .menu button[aria-selected='true'] { background: var(--hover-background); }",
      ".menu button[aria-selected='true'] { font-weight: 600; }",
    ].join("\n");
    const bar = document.createElement("div");
    bar.className = "bar";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "choice";
    button.disabled = true;
    button.setAttribute("aria-haspopup", "listbox");
    button.setAttribute("aria-expanded", "false");
    button.title = "Open a bot";
    button.setAttribute("aria-label", "Open a bot");
    button.appendChild(plusIcon());
    button.addEventListener("click", function () {
      if (button.disabled || !roster.length) {
        closeMenu();
        return;
      }
      if (menu.hidden) {
        menu.hidden = false;
        button.setAttribute("aria-expanded", "true");
        if (filterInput) {
          filterInput.focus({ preventScroll: true });
        }
      } else {
        closeMenu();
      }
    });
    const slot = document.createElement("div");
    slot.className = "slot";
    const list = document.createElement("div");
    list.className = "menu";
    list.hidden = true;
    const bots = document.createElement("div");
    bots.className = "roster";
    bots.setAttribute("role", "listbox");
    bots.addEventListener("click", function (event) {
      const item = event.target.closest("button");
      if (!item || !bots.contains(item)) {
        return;
      }
      openBot(item.dataset.id || "");
    });
    const none = document.createElement("div");
    none.className = "empty";
    none.hidden = true;
    none.textContent = "No matches";
    const filter = document.createElement("input");
    filter.className = "filter";
    filter.type = "search";
    filter.placeholder = "Search...";
    filter.setAttribute("aria-label", "Search bots");
    filter.autocomplete = "off";
    filter.spellcheck = false;
    // Closed shadow retargets these keys to the host. grok.com then treats
    // them as page keys and moves focus to the composer after the first one.
    function keepKey(event) {
      event.stopPropagation();
    }
    filter.addEventListener("input", function (event) {
      keepKey(event);
      setQuery(filter.value);
    });
    for (const type of ["keyup", "keypress", "beforeinput", "compositionstart", "compositionupdate", "compositionend"]) {
      filter.addEventListener(type, keepKey);
    }
    filter.addEventListener("blur", function (event) {
      if (!menu || menu.hidden) {
        return;
      }
      const next = event.relatedTarget;
      if (next && next.getRootNode && next.getRootNode() === filter.getRootNode()) {
        return;
      }
      queueMicrotask(function () {
        if (!filterInput || !menu || menu.hidden || filterInput.matches(":focus")) {
          return;
        }
        filterInput.focus({ preventScroll: true });
      });
    });
    filter.addEventListener("keydown", function (event) {
      keepKey(event);
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu();
        if (choice) {
          choice.focus({ preventScroll: true });
        }
        return;
      }
      if (event.key !== "Enter" || composing(event)) {
        return;
      }
      event.preventDefault();
      openOnlyMatch();
    });
    list.append(bots, none, filter);
    slot.append(button);
    bar.append(slot, list);
    shadow.append(style, bar);
    choice = button;
    menu = list;
    rosterBox = bots;
    filterInput = filter;
    filterEmpty = none;
    if (!roster.length && !rosterKnown) {
      const cached = readRoster();
      if (cached.bots.length) {
        roster = cached.bots;
        pinned = cached.pinned;
        sections = cached.sections;
        rosterKnown = true;
      }
    }
    paint();
  };

  unmountBotPicker = function () {
    choice = null;
    menu = null;
    rosterBox = null;
    filterInput = null;
    filterEmpty = null;
    menuRows = [];
    query = "";
    host = null;
  };

  window.addEventListener("keydown", function (event) {
    if (!shieldField(event)) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      if (choice) {
        choice.focus({ preventScroll: true });
      }
      return;
    }
    if (event.key === "Enter" && !composing(event)) {
      event.preventDefault();
      openOnlyMatch();
    }
  }, true);
  for (const type of ["keyup", "keypress", "beforeinput"]) {
    window.addEventListener(type, shieldField, true);
  }
  window.addEventListener("input", function (event) {
    if (!shieldField(event)) {
      return;
    }
    // The key was stopped before it reached the field, so the field's own
    // input listener does not run. The value is already in the field.
    setQuery(filterInput ? filterInput.value : "");
  }, true);

  window.addEventListener("message", function (event) {
    const data = botsMessage(event);
    if (!data) {
      return;
    }
    const hasLayout = Array.isArray(data.pinned) || Array.isArray(data.sections);
    acceptBots(data.bots, data.settled === true, hasLayout ? data : null);
  });

  document.addEventListener(
    "mousedown",
    function (event) {
      if (!menu || menu.hidden) {
        return;
      }
      if (host && event.target === host) {
        return;
      }
      closeMenu();
    },
    true
  );
})();
