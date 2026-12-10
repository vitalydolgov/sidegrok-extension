// The tab list model: which bots have open tabs, kept in step with
// browser.storage.local so the list survives the sidebar document being
// destroyed. Pure state and storage; the strip and the picker's menu are
// its views and hear every change through onChange. The storage is
// injected, so the model runs in a plain node process for tests.

var createTabsModel;

(function () {
  createTabsModel = function (options) {
    const storage = options.storage;
    const key = options.key;

    let order = [];
    let urls = {};
    let names = {};
    // The generation of this list this document last wrote or applied.
    // Reads can return a snapshot older than a write this document already
    // made: a fresh install's storage is slow, and the re-read after a
    // change event can echo one. Applying an older generation would drop
    // tabs, so every saved set carries its generation, and stale ones are
    // ignored.
    let version = 0;
    // Whether the mount-time read has resolved. Until it has, this document
    // holds its opens and unpins in memory only: writing first would replace
    // the saved list with one that has not been read yet.
    let known = false;
    // Tabs unpinned before that read resolved; the snapshot it returns is
    // older than the unpin, and the merge must not bring them back.
    let dropped = new Set();
    let listener = null;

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

    function notify() {
      if (listener) {
        listener();
      }
    }

    function save() {
      version += 1;
      storage
        .set({ [key]: { order: order, urls: urls, names: names, version: version } })
        .catch(function () {});
    }

    // Writes wait for the read; restore persists what the merge produced.
    function persist() {
      if (known) {
        save();
      }
    }

    // The mount-time read can land after tabs were already opened or closed
    // here. Merge instead of replace: saved ids keep their order, ones
    // opened here follow, ones closed here stay gone.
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

    // A wholesale replace, for storage change events. Only a newer
    // generation applies: this document's own write comes back through the
    // event too, and the re-read behind it can lag the write.
    function applyTabs(value) {
      if (!value || typeof value !== "object") {
        return false;
      }
      const saved = typeof value.version === "number" ? value.version : 0;
      if (saved <= version) {
        return false;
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
      return true;
    }

    return {
      onChange: function (fn) {
        listener = fn;
      },
      // The mount read: merge the saved set with what happened meanwhile,
      // then persist the result and let the views know.
      restore: function (value) {
        mergeTabs(value);
        dropped.clear();
        known = true;
        save();
        notify();
      },
      // A failed read still opens the gate; there is nothing to merge.
      markRead: function () {
        known = true;
      },
      // A newer generation from another document. The caller re-reads
      // storage (the change event's newValue is an Xray wrapper) and hands
      // the snapshot here; stale echoes change nothing.
      applyStored: function (value) {
        if (applyTabs(value)) {
          notify();
        }
      },
      add: function (id, url, name) {
        if (!order.includes(id)) {
          order.push(id);
        }
        if (typeof url === "string" && url) {
          urls[id] = url;
        }
        if (typeof name === "string" && name) {
          names[id] = name;
        }
        persist();
        notify();
      },
      remove: function (id) {
        order = order.filter(function (kept) {
          return kept !== id;
        });
        delete urls[id];
        delete names[id];
        if (!known) {
          dropped.add(id);
        }
        persist();
        notify();
      },
      has: function (id) {
        return order.includes(id);
      },
      snapshot: function () {
        return { order: order, urls: urls, names: names, version: version, known: known };
      },
    };
  };
})();
