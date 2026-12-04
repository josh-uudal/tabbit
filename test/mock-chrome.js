/**
 * @file A fake `chrome.*` good enough to run the real popup and detail page in
 * an ordinary browser tab. Nothing here reimplements Tabbit's own logic — it
 * only stands in for the extension APIs, so what gets exercised is the real
 * `popup.js` / `modal.js` against the real `lib/` modules.
 *
 * Storage is in-memory and per-page-load, so every harness run starts from the
 * seed it asks for. Calls that would touch the browser (creating tabs, closing
 * them, messaging the worker) are recorded on `chrome._log` instead of
 * happening, which is what the assertions read.
 * @module test/mock-chrome
 */

/**
 * Install a fake `chrome` on `globalThis`.
 * @param {{groups?: object[], settings?: object, tabs?: object[]}} [seed] Initial state.
 * @returns {object} The installed fake, for direct inspection.
 */
export function installMockChrome(seed = {}) {
  // Keys match config/constants.js STORAGE_KEYS.
  const local = {
    groups: seed.groups ?? [],
    settings: seed.settings ?? {},
  };
  const session = {};
  const log = [];

  // The real API resolves with only the requested keys; code that asks for one
  // key and reads the whole bag would pass here but fail in the extension.
  const read = (store) => (keys) => {
    if (keys == null) return Promise.resolve({ ...store });
    const wanted = Array.isArray(keys) ? keys : [keys];
    const out = {};
    wanted.forEach((k) => { if (k in store) out[k] = store[k]; });
    return Promise.resolve(out);
  };
  // Like the real API, a write to local storage tells every onChanged listener
  // which keys changed, after the write has landed.
  const changeListeners = [];
  const write = (store) => (obj) => {
    const before = {};
    Object.keys(obj).forEach((k) => { if (k in store) before[k] = structuredClone(store[k]); });
    Object.assign(store, structuredClone(obj));
    if (store === local) {
      const changes = {};
      Object.keys(obj).forEach((k) => {
        changes[k] = { newValue: structuredClone(obj[k]) };
        if (k in before) changes[k].oldValue = before[k];
      });
      queueMicrotask(() => changeListeners.forEach((fn) => fn(changes, "local")));
    }
    return Promise.resolve();
  };

  let nextTabId = 1000;
  const openTabs = (seed.tabs ?? []).map((t, i) => ({
    id: i + 1, index: i, windowId: 1, active: i === 0,
    title: `Tab ${i + 1}`, url: "https://example.com/", favIconUrl: "", ...t,
  }));

  const chrome = {
    _log: log,
    _local: local,
    _session: session,
    _tabs: openTabs,
    runtime: {
      id: "mock-extension-id",
      lastError: undefined,
      getURL: (p) => new URL(`../${p}`, import.meta.url).href,
      sendMessage: (msg) => { log.push({ api: "runtime.sendMessage", msg }); return Promise.resolve({ ok: true }); },
      openOptionsPage: () => { log.push({ api: "runtime.openOptionsPage" }); },
      onMessage: { addListener() {} },
    },
    storage: {
      local: { get: read(local), set: write(local), remove: () => Promise.resolve() },
      session: { get: read(session), set: write(session) },
      onChanged: { addListener: (fn) => changeListeners.push(fn) },
    },
    tabs: {
      query: (q) => {
        log.push({ api: "tabs.query", q });
        return Promise.resolve(q && q.active ? openTabs.filter((t) => t.active) : [...openTabs]);
      },
      create: ({ url, active }) => {
        const tab = { id: nextTabId++, url, active: active !== false, title: url, windowId: 1 };
        log.push({ api: "tabs.create", url });
        openTabs.push(tab);
        return Promise.resolve(tab);
      },
      remove: (ids) => {
        const list = Array.isArray(ids) ? ids : [ids];
        log.push({ api: "tabs.remove", ids: list });
        list.forEach((id) => {
          const at = openTabs.findIndex((t) => t.id === id);
          if (at !== -1) openTabs.splice(at, 1);
        });
        return Promise.resolve();
      },
      getCurrent: () => Promise.resolve(openTabs[0]),
      update: (id, props) => { log.push({ api: "tabs.update", id, props }); return Promise.resolve(); },
      onUpdated: { addListener() {} },
      onRemoved: { addListener() {} },
      onActivated: { addListener() {} },
    },
    alarms: {
      _alarms: [],
      create: (name, info) => { log.push({ api: "alarms.create", name, info }); },
      clear: () => Promise.resolve(true),
      getAll: () => Promise.resolve([]),
      onAlarm: { addListener() {} },
    },
    notifications: { create: (...a) => { log.push({ api: "notifications.create", a }); } },
    windows: { onFocusChanged: { addListener() {} }, WINDOW_ID_NONE: -1 },
    sidePanel: {
      open: (o) => { log.push({ api: "sidePanel.open", o }); return Promise.resolve(); },
      setPanelBehavior: (o) => { log.push({ api: "sidePanel.setPanelBehavior", o }); return Promise.resolve(); },
      setOptions: (o) => { log.push({ api: "sidePanel.setOptions", o }); return Promise.resolve(); },
    },
    action: { setPopup: (o) => { log.push({ api: "action.setPopup", o }); return Promise.resolve(); } },
    // A shortcut the user changed, so a page that hard-codes the default shows up.
    commands: {
      getAll: () => Promise.resolve([{ name: "open-side-panel", shortcut: "Ctrl+Shift+Y", description: "Open Tabbit" }]),
      onCommand: { addListener() {} },
    },
    contextMenus: {
      create: (o) => { log.push({ api: "contextMenus.create", o }); },
      removeAll: () => { log.push({ api: "contextMenus.removeAll" }); return Promise.resolve(); },
      onClicked: { addListener() {} },
    },
  };

  globalThis.chrome = chrome;
  return chrome;
}

/**
 * Build `n` plausible open tabs for the create form's picker.
 * @param {number} n How many.
 * @returns {object[]} Tab-shaped objects.
 */
export function fakeTabs(n) {
  return Array.from({ length: n }, (_, i) => ({
    title: `Example page ${i + 1}`,
    url: `https://example.com/page-${i + 1}`,
    favIconUrl: "",
  }));
}
