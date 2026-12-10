// Plain-node tests for the tab list model: the storage rules that kept
// eating tabs in the field (stale reads, pre-read opens and unpins, echo
// writes). Run with: node tabs-model.test.js

var createTabsModel;

(function () {
  const fs = require("fs");
  eval(fs.readFileSync("tabs-model.js", "utf8"));

  let failed = 0;

  function check(name, condition, detail) {
    if (condition) {
      console.log("ok   " + name);
    } else {
      failed += 1;
      console.log("FAIL " + name + " " + JSON.stringify(detail));
    }
  }

  function fakeStorage() {
    const saved = {};
    const writes = [];
    return {
      saved: saved,
      writes: writes,
      set: function (value) {
        Object.assign(saved, value);
        writes.push(JSON.parse(JSON.stringify(value)));
        return Promise.resolve();
      },
    };
  }

  function savedSet(storage) {
    return storage.saved.tabs;
  }

  // 1) A pre-read open is not written, but the merge keeps it.
  const s1 = fakeStorage();
  const m1 = createTabsModel({ storage: s1, key: "tabs" });
  m1.add("a", "https://grok.com/bot/a", "Alpha");
  check("pre-read add does not write", s1.writes.length === 0, s1.writes);
  m1.restore({ order: ["b"], urls: { b: "https://grok.com/bot/b" }, names: { b: "Beta" }, version: 5 });
  check("merge keeps saved order first", m1.snapshot().order.join(",") === "b,a", m1.snapshot());
  check("merge persists the merged set", savedSet(s1).order.join(",") === "b,a", savedSet(s1));
  check("merge adopts the saved generation", m1.snapshot().version === 6, m1.snapshot());
  check("merge fills the saved name", m1.snapshot().names.b === "Beta", m1.snapshot().names);

  // 2) A pre-read unpin is not written and the merge must not resurrect it.
  const s2 = fakeStorage();
  const m2 = createTabsModel({ storage: s2, key: "tabs" });
  m2.restore({ order: ["x", "y", "z"], urls: {}, names: {}, version: 1 });
  const s3 = fakeStorage();
  const m3 = createTabsModel({ storage: s3, key: "tabs" });
  m3.remove("y");
  check("pre-read remove does not write", s3.writes.length === 0, s3.writes);
  m3.restore({ order: ["x", "y", "z"], urls: {}, names: {}, version: 1 });
  check("merge leaves the pre-read unpin dead", m3.snapshot().order.join(",") === "x,z", m3.snapshot());

  // 3) An echo of this document's own write changes nothing.
  const s4 = fakeStorage();
  const m4 = createTabsModel({ storage: s4, key: "tabs" });
  let heard = 0;
  m4.onChange(function () {
    heard += 1;
  });
  m4.restore({ order: ["x"], urls: {}, names: {}, version: 3 });
  const before = heard;
  m4.applyStored(savedSet(s4));
  check("echo write is ignored", heard === before, { before: before, heard: heard });

  // 4) A stale snapshot (older generation) is ignored.
  m4.applyStored({ order: ["q"], urls: {}, names: {}, version: 1 });
  check("stale generation is ignored", m4.snapshot().order.join(",") === "x", m4.snapshot());

  // 5) A newer external write replaces and notifies.
  m4.applyStored({ order: ["q", "x"], urls: { q: "u" }, names: { q: "Qu" }, version: 20 });
  check("newer generation applies", m4.snapshot().order.join(",") === "q,x", m4.snapshot());
  check("newer generation notifies", heard === before + 1, { before: before, heard: heard });
  check("has() answers", m4.has("q") === true && m4.has("nope") === false, m4.snapshot().order);

  // 6) Post-read mutations write with a bumped generation.
  const writesBefore = s4.writes.length;
  m4.add("r", "https://grok.com/bot/r", "Rho");
  check("post-read add writes", s4.writes.length === writesBefore + 1, s4.writes);
  check("post-read add bumps version", m4.snapshot().version === 21, m4.snapshot());
  m4.remove("q");
  check("post-read remove writes", savedSet(s4).order.join(",") === "x,r", savedSet(s4));

  // 7) A failed read still opens the gate.
  const s5 = fakeStorage();
  const m5 = createTabsModel({ storage: s5, key: "tabs" });
  m5.markRead();
  m5.add("a", "u", "A");
  check("markRead opens the write gate", savedSet(s5).order.join(",") === "a", savedSet(s5));

  // 8) Legacy storage without a generation still restores.
  const s6 = fakeStorage();
  const m6 = createTabsModel({ storage: s6, key: "tabs" });
  m6.restore({ order: ["legacy"] });
  check("legacy snapshot applies", m6.snapshot().order.join(",") === "legacy", m6.snapshot());

  if (failed) {
    process.exit(1);
  }
  console.log("ALL TABS MODEL TESTS PASSED");
})();
