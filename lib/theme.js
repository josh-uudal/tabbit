/**
 * @file Puts the chosen theme on <html>, on every page. A plain script in the
 * head rather than a module, so it runs before the first paint: the last theme
 * is kept in localStorage because chrome.storage can only answer later, and a
 * light popup would flash dark on every open.
 */
(() => {
  const apply = (theme) => {
    const name = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = name;
    localStorage.setItem("tabbit-theme", name);
  };
  apply(localStorage.getItem("tabbit-theme"));
  chrome.storage.local.get("settings").then(({ settings }) => apply(settings?.theme));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) apply(changes.settings.newValue?.theme);
  });
})();
