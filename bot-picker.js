// The bottom strip: the picker with the tab strip of open bots as its
// subcomponent. None of it is part of grok.com's header.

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
  let rosterKnown = false;
  // Rows the menu was built from. Search filters these, so a roster refresh
  // does not swap the list under an open menu.
  let menuRows = [];
  let query = "";
  let navigating = false;
  let navWatch = 0;
  // Built as elements inside the picker shadow. An image file would not take
  // the shadow's currentColor and background color.
  function botIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const shape = "M228.541 114.228C228.541 130.133 225.184 145.994 218.738 160.534C212.674 174.217 203.904 186.669 193.065 196.988C155.933 232.34 99.497 238.596 55.5255 212.24C45.097 205.99 35.6851 198.072 27.7451 188.866C19.1926 178.953 12.3686 167.569 7.65781 155.351C2.60712 142.264 0 128.257 0 114.228C0 98.3219 3.35751 82.4611 9.80315 67.9215C15.8672 54.2382 24.6377 41.7862 35.4767 31.4668C72.6081 -3.88483 129.044 -10.1413 173.016 16.2153C183.444 22.4653 192.856 30.3829 200.796 39.5896C209.349 49.5018 216.173 60.8859 220.883 73.1037C225.934 86.1906 228.541 100.198 228.541 114.228Z";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "-15 -15 259 259");
    svg.setAttribute("aria-hidden", "true");
    const clip = document.createElementNS(ns, "clipPath");
    clip.setAttribute("id", "sidegrok-bot-clip");
    const clipShape = document.createElementNS(ns, "path");
    clipShape.setAttribute("d", shape);
    clip.appendChild(clipShape);
    const defs = document.createElementNS(ns, "defs");
    defs.appendChild(clip);
    svg.appendChild(defs);
    const body = document.createElementNS(ns, "path");
    body.setAttribute("class", "body");
    body.setAttribute("d", shape);
    svg.appendChild(body);
    const eyes = document.createElementNS(ns, "g");
    eyes.setAttribute("clip-path", "url(#sidegrok-bot-clip)");
    for (const d of [
      "M130.36 45.98L132.71 46.19L134.98 46.81L137.11 47.83L138.97 49.28L140.47 51.09L141.68 53.12L142.73 55.23L143.76 57.36L144.78 59.49L145.79 61.62L146.79 63.76L147.76 65.91L148.71 68.07L149.63 70.25L150.52 72.43L151.37 74.63L151.99 76.91L152.10 79.26L151.64 81.57L150.59 83.68L149.04 85.45L147.10 86.78L144.90 87.62L142.56 87.93L140.22 87.71L137.98 86.99L135.93 85.82L134.17 84.24L132.78 82.34L131.69 80.25L130.77 78.08L129.87 75.89L128.94 73.72L128.00 71.56L127.03 69.40L126.05 67.26L125.05 65.12L124.03 62.99L122.93 60.90L121.87 58.79L121.03 56.59L120.72 54.26L121.10 51.93L122.15 49.83L123.75 48.10L125.76 46.89L128.01 46.19Z",
      "M176.61 37.08L178.72 37.59L180.70 38.48L182.52 39.65L184.20 41.03L185.71 42.59L187.03 44.31L188.20 46.14L189.26 48.03L190.27 49.96L191.26 51.89L192.23 53.84L193.16 55.80L194.05 57.78L194.92 59.77L195.74 61.78L196.53 63.80L197.27 65.84L197.97 67.90L198.47 70.01L198.63 72.18L198.40 74.33L197.58 76.33L195.95 77.72L193.83 78.08L191.71 77.65L189.76 76.69L188.03 75.38L186.53 73.82L185.28 72.05L184.25 70.13L183.40 68.14L182.63 66.11L181.87 64.07L181.07 62.05L180.25 60.04L179.39 58.05L178.49 56.07L177.57 54.10L176.61 52.15L175.62 50.22L174.59 48.31L173.53 46.41L172.54 44.48L171.86 42.42L171.76 40.26L172.62 38.30L174.45 37.19Z",
    ]) {
      const eye = document.createElementNS(ns, "path");
      eye.setAttribute("class", "eye");
      eye.setAttribute("d", d);
      eyes.appendChild(eye);
    }
    svg.appendChild(eyes);
    return svg;
  }
  // Lucide plus. The button opens the roster menu; the tabs carry bot names.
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

  function readRoster() {
    try {
      const parsed = JSON.parse(sessionStorage.getItem(ROSTER_KEY) || "null");
      if (Array.isArray(parsed)) {
        return { bots: botRows(parsed), pinned: [] };
      }
      if (parsed && typeof parsed === "object") {
        return { bots: botRows(parsed.bots), pinned: idRows(parsed.pinned) };
      }
    } catch (error) {}
    return { bots: [], pinned: [] };
  }

  function writeRoster() {
    try {
      sessionStorage.setItem(
        ROSTER_KEY,
        JSON.stringify({ bots: roster, pinned: pinned })
      );
    } catch (error) {}
  }

  // Pinned bots lead under their own heading, and a separator holds the
  // rest of the list apart from them. With no pins there is nothing to
  // divide, so the whole list is flat.
  function menuGroups() {
    const byId = new Map();
    const listed = [];
    for (const bot of roster) {
      if (!bot || typeof bot.id !== "string" || typeof bot.name !== "string" || byId.has(bot.id)) {
        continue;
      }
      if (order.includes(bot.id)) {
        continue;
      }
      byId.set(bot.id, bot);
      listed.push(bot);
    }
    const pinnedBots = [];
    for (const id of pinned) {
      const bot = byId.get(id);
      if (bot) {
        pinnedBots.push(bot);
      }
    }
    const rest = listed.filter(function (bot) {
      return !pinnedBots.includes(bot);
    });
    if (!pinnedBots.length) {
      return [{ title: "", bots: rest }];
    }
    const groups = [{ title: "Pinned", bots: pinnedBots }];
    if (rest.length) {
      groups.push({ title: "", bots: rest, after: "split" });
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
      if (group.after === "split") {
        const split = document.createElement("hr");
        section.appendChild(split);
      }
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
    // An empty roster is still loading, or the account has no bots. Bots with
    // open tabs are chips already and are left out of the menu; when nothing
    // is left to open, the button stays shut.
    choice.disabled = !menuGroups().some(function (group) {
      return group.bots.length > 0;
    });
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

  function acceptBots(bots, settled, pins) {
    let next = botRows(bots);
    let nextPinned = pinned;
    if (!next.length) {
      const cached = roster.length ? { bots: roster, pinned: pinned } : readRoster();
      if (cached.bots.length) {
        next = cached.bots;
        if (pins === null) {
          nextPinned = cached.pinned;
        }
      } else if (settled) {
        roster = [];
        pinned = [];
        rosterKnown = true;
        paint();
        return;
      } else {
        paint();
        return;
      }
    } else if (pins === null && !rosterKnown) {
      // The first fiber list carries no pins. Take them from the cache
      // before writeRoster replaces it.
      nextPinned = readRoster().pinned;
    }
    if (pins !== null) {
      nextPinned = idRows(pins);
    }
    roster = next;
    pinned = nextPinned;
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

  // ---------------------------------------------------------------------
  // The tab strip, a subcomponent of the picker: every open bot as a chip.

  let strip = null;
  let chipStyle = null;
  let timer = 0;
  // The generation of the tab set this document last wrote or applied.
  // Reads can return a snapshot older than a write this document already
  // made: a fresh install's storage is slow, and the re-read after a change
  // event can echo one. Applying an older generation would drop tabs, so
  // every saved set carries its generation, and stale ones are ignored.
  let version = 0;
  // Whether the mount-time read has resolved. Until it has, this document
  // holds its opens and unpins in memory only: writing first would replace
  // the saved set with a list that has not been read yet.
  let known = false;
  // Tabs unpinned before that read resolved; the snapshot it returns is
  // older than the unpin, and the merge must not bring them back.
  let dropped = new Set();
  let order = [];
  let urls = {};
  let names = {};
  let rosterNames = {};
  let lastPath = "";
  let lastSignature = "";
  // A closed tab whose bot page is still on screen. The auto-open rule
  // must not resurrect it while the leave is catching up.
  let suppressed = "";
  // The chip a click is moving to. It highlights at once, before Grok's
  // router paints the bot; the URL poll takes over once the move lands, and
  // it clears a move that has not landed in time.
  let pending = "";
  let pendingSince = 0;

  function activeId() {
    return pending || currentBotId();
  }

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

  // A wholesale replace, for storage change events. Only a newer
  // generation applies: this document's own write comes back through the
  // event too, and the re-read behind it can lag the write.
  function acceptTabs(value) {
    if (!value || typeof value !== "object") {
      return;
    }
    const saved = typeof value.version === "number" ? value.version : 0;
    if (saved <= version) {
      return;
    }
    version = saved;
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

  // The mount-time read can land after bots were already opened or closed
  // in this document. Merge instead of replace: saved ids keep their order,
  // ones opened here follow, ones unpinned here stay gone.
  function mergeTabs(value) {
    if (!value || typeof value !== "object") {
      return;
    }
    const saved = typeof value.version === "number" ? value.version : 0;
    if (saved > version) {
      version = saved;
    }
    const merged = [];
    for (const id of idRows(value.order)) {
      if (!dropped.has(id)) {
        merged.push(id);
      }
    }
    for (const id of order) {
      if (!merged.includes(id)) {
        merged.push(id);
      }
    }
    order = merged;
    for (const id of order) {
      if (value.urls && typeof value.urls[id] === "string" && !urls[id]) {
        urls[id] = value.urls[id];
      }
      if (value.names && typeof value.names[id] === "string" && !names[id]) {
        names[id] = value.names[id];
      }
    }
  }

  function saveTabs() {
    version += 1;
    browser.storage.local
      .set({ [TABS_KEY]: { order: order, urls: urls, names: names, version: version } })
      .catch(function () {});
  }

  // Opens and unpins before the read lands only change this document; the
  // merge persists them once it does. The picker hears about either.
  function persistTabs() {
    paint();
    if (known) {
      saveTabs();
    }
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
    if (!known) {
      dropped.add(id);
    }
    persistTabs();
    if (id === currentBotId()) {
      suppressed = id;
      if (next) {
        window.postMessage({ source: "sidegrok-open-bot", id: next }, location.origin);
      } else {
        window.postMessage({ source: "sidegrok-open-home" }, location.origin);
      }
    }
    renderStrip(activeId());
  }

  // A tab opens on the first visit. The saved URL is where that bot was last
  // seen; the thread itself is Grok's, so a plain /bot/<id> push resumes it.
  function trackPath() {
    if (!strip) {
      return;
    }
    readRosterNames();
    // A move that never landed falls back to the chip the page still shows.
    if (pending && currentBotId() !== pending && Date.now() - pendingSince > 2000) {
      pending = "";
    }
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
        persistTabs();
      }
    }
    renderStrip(activeId());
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

  function renderStrip(active) {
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

  // The optimistic highlight on click. Unlike render, this must not rebuild
  // the chips: that would detach the clicked button mid-dispatch and kill
  // the click. The signature is kept in step so a later render stays a no-op.
  function markActive(active) {
    if (!strip) {
      return;
    }
    lastSignature = signatureOf(active);
    for (const chip of strip.children) {
      chip.dataset.active = chip.dataset.id === active ? "true" : "false";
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
      if (currentBotId() === id || pending === id) {
        return;
      }
      pending = id;
      pendingSince = Date.now();
      markActive(id);
      window.postMessage({ source: "sidegrok-open-bot", id: id }, location.origin);
    });
    const close = document.createElement("button");
    close.type = "button";
    close.className = "close";
    close.title = "Unpin bot";
    close.setAttribute("aria-label", "Unpin " + name);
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
            known: known,
            version: version,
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
    // changes[TABS_KEY].newValue reaches a content script as an Xray
    // wrapper, where Array.isArray reads false. Re-read it instead.
    browser.storage.local
      .get(TABS_KEY)
      .then(
        function (stored) {
          acceptTabs(stored[TABS_KEY]);
          renderStrip(activeId());
        },
        function () {}
      );
  }

  function mountStrip(shadow) {
    const bar = shadow && shadow.querySelector(".bar");
    if (!bar || strip) {
      return;
    }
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
    chipStyle = sheet;
    window.addEventListener("message", onMessage);
    browser.storage.onChanged.addListener(onStorageChanged);
    browser.storage.local
      .get(TABS_KEY)
      .then(
        function (stored) {
          mergeTabs(stored[TABS_KEY]);
          dropped.clear();
          saveTabs();
          paint();
        },
        function () {}
      )
      .finally(function () {
        known = true;
        trackPath();
      });
    readRosterNames();
    timer = setInterval(trackPath, 250);
  }

  function unmountStrip() {
    if (timer) {
      clearInterval(timer);
      timer = 0;
    }
    window.removeEventListener("message", onMessage);
    browser.storage.onChanged.removeListener(onStorageChanged);
    version = 0;
    known = false;
    dropped.clear();
    lastPath = "";
    lastSignature = "";
    suppressed = "";
    pending = "";
    pendingSince = 0;
    if (strip) {
      strip.remove();
      strip = null;
    }
    if (chipStyle) {
      chipStyle.remove();
      chipStyle = null;
    }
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
      "  width: auto;",
      "  min-width: 28px;",
      "  height: 28px;",
      "  padding: 0 6px;",
      "  display: flex;",
      "  align-items: center;",
      "  justify-content: center;",
      "  gap: 4px;",
      "  background: transparent;",
      "  border: 0;",
      "  outline: 0;",
      "  border-radius: 6px;",
      "}",
      "button.choice svg { width: 16px; height: 16px; display: block; }",
      "button.choice svg .body { fill: currentColor; }",
      "button.choice svg .eye { fill: var(--background); }",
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
      ".menu hr {",
      "  border: 0;",
      "  border-top: 1px solid var(--border);",
      "  margin: 4px 0;",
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
    button.title = "Pin a bot";
    button.setAttribute("aria-label", "Pin a bot");
    button.append(plusIcon(), botIcon());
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
        rosterKnown = true;
      }
    }
    mountStrip(shadow);
    paint();
  };

  unmountBotPicker = function () {
    unmountStrip();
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
    // Without pins the roster message is only a fiber list; null keeps the
    // cached pins instead of wiping them.
    const pins = Array.isArray(data.pinned) ? data.pinned : null;
    acceptBots(data.bots, data.settled === true, pins);
  });

  // A closed shadow retargets every panel click to the host, so the menu
  // cannot ask which part was hit. Only a hit on the menu or its button
  // keeps it open; anywhere else in the strip hides it.
  function insidePicker(x, y) {
    const menuBox = menu.getBoundingClientRect();
    if (x >= menuBox.left && x <= menuBox.right && y >= menuBox.top && y <= menuBox.bottom) {
      return true;
    }
    const buttonBox = choice.getBoundingClientRect();
    return x >= buttonBox.left && x <= buttonBox.right && y >= buttonBox.top && y <= buttonBox.bottom;
  }

  document.addEventListener(
    "mousedown",
    function (event) {
      if (!menu || menu.hidden) {
        return;
      }
      if (host && event.target === host) {
        if (insidePicker(event.clientX, event.clientY)) {
          return;
        }
      }
      closeMenu();
    },
    true
  );
})();
