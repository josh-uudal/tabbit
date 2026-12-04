/**
 * @file Draws an action menu from a list of {@link module:lib/group-actions}
 * items, so the group page, the popup and the side panel all show the same
 * labelled entries the same way. The group page fills its own ⋯ popover with
 * {@link renderMenuItems}; the popup and panel open {@link openFloatingMenu}
 * next to whatever was clicked or right-clicked.
 * @module lib/group-menu
 */

/**
 * Fill a container with one button per item (and a rule per divider). The
 * container's old contents are replaced.
 * @param {HTMLElement} container Where the entries go.
 * @param {import("./group-actions.js").MenuItem[]} items The entries.
 * @param {(id: string) => void} onPick Called with the picked entry's id.
 * @returns {void}
 */
export function renderMenuItems(container, items, onPick) {
  container.replaceChildren();
  for (const item of items) {
    if (item.divider) {
      const rule = document.createElement("div");
      rule.className = "menu-divider";
      rule.setAttribute("role", "separator");
      container.appendChild(rule);
      continue;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "menu-item" + (item.danger ? " menu-danger" : "");
    btn.setAttribute("role", "menuitem");
    btn.dataset.action = item.id;
    btn.innerHTML = item.icon;
    const label = document.createElement("span");
    label.textContent = item.label;
    btn.appendChild(label);
    btn.addEventListener("click", (e) => { e.stopPropagation(); onPick(item.id); });
    container.appendChild(btn);
  }
}

/**
 * Keyboard handling shared by every action menu: ↑↓ move (wrapping), Home and
 * End jump to the ends, Esc or Tab close it. Enter and Space are left to the
 * focused entry's own button. Keys it handles go no further, so the page's
 * own shortcuts (Esc, arrow stepping) don't fire as well.
 * @param {KeyboardEvent} e The keydown, from inside the menu.
 * @param {HTMLElement} menu The menu.
 * @param {() => void} close Closes it and puts focus back.
 * @returns {void}
 */
export function menuKeydown(e, menu, close) {
  const list = [...menu.querySelectorAll(".menu-item")];
  const i = list.indexOf(document.activeElement);
  let next = null;
  if (e.key === "ArrowDown") next = list[(i + 1) % list.length];
  else if (e.key === "ArrowUp") next = list[(i - 1 + list.length) % list.length];
  else if (e.key === "Home") next = list[0];
  else if (e.key === "End") next = list[list.length - 1];
  else if (e.key === "Escape" || e.key === "Tab") {
    e.preventDefault();
    e.stopPropagation();
    close();
    return;
  } else return;
  e.preventDefault();
  e.stopPropagation();
  next?.focus();
}

/** Gap kept between a floating menu and the window's edges, in px. */
const EDGE = 4;

/**
 * The open floating menu, if any.
 * @type {{menu: HTMLElement, anchor: HTMLElement|null, refind: (() => HTMLElement|null)|null, cleanup: () => void}|null}
 */
let open = null;

/**
 * Open a menu floating over the page, under an element (its right edges
 * lined up) or at a point (where a right-click happened). It flips above the
 * anchor when there's no room below, and never leaves the window. One is open
 * at a time; opening it again from the same element closes it.
 *
 * Keyboard: focus moves to the first entry, ↑↓ (and Home/End) move, Enter or
 * Space picks, Esc or Tab closes and gives focus back to the element.
 * @param {HTMLElement|{x: number, y: number}} anchor The element or point.
 * @param {import("./group-actions.js").MenuItem[]} items The entries.
 * @param {(id: string) => void} onPick Called with the picked entry's id,
 *   after the menu has closed.
 * @param {{onOpen?: (menu: HTMLElement) => void, onClose?: () => void, label?: string, keepOnResize?: boolean}} [opts]
 *   `onOpen` runs once the menu is placed (the popup uses it to grow its
 *   window to fit); `onClose` when it goes; `label` names it for screen
 *   readers; `keepOnResize` leaves it open when the window resizes (the
 *   popup's window resizes itself to fit the menu it just opened).
 * @returns {HTMLElement|null} The menu, or null if this click closed it.
 */
export function openFloatingMenu(anchor, items, onPick, opts = {}) {
  const el = anchor instanceof HTMLElement ? anchor : null;
  if (open && el && open.anchor === el) { closeFloatingMenu(); return null; }
  closeFloatingMenu({ focus: false });

  const menu = document.createElement("div");
  menu.className = "gm-menu";
  menu.setAttribute("role", "menu");
  if (opts.label) menu.setAttribute("aria-label", opts.label);
  renderMenuItems(menu, items, (id) => { closeFloatingMenu(); onPick(id); });
  menu.style.position = "fixed";
  menu.style.visibility = "hidden";
  document.body.appendChild(menu);
  place(menu, el ? el.getBoundingClientRect() : null, el ? null : anchor);
  menu.style.visibility = "";

  const onKey = (e) => menuKeydown(e, menu, () => closeFloatingMenu());
  // Outside presses close it; a press on the element it hangs from is left to
  // that element's own click, which closes it (see the toggle above).
  const onDown = (e) => {
    if (menu.contains(e.target) || (el && el.contains(e.target))) return;
    closeFloatingMenu({ focus: false });
  };
  const onAway = () => closeFloatingMenu({ focus: false });
  const onResize = () => { if (!opts.keepOnResize) onAway(); };
  const onScroll = (e) => { if (!menu.contains(e.target)) onAway(); };
  menu.addEventListener("keydown", onKey);
  document.addEventListener("pointerdown", onDown, true);
  window.addEventListener("resize", onResize);
  window.addEventListener("blur", onAway);
  document.addEventListener("scroll", onScroll, true);
  el?.setAttribute("aria-expanded", "true");

  open = {
    menu,
    anchor: el,
    refind: el ? refinder(el) : null,
    cleanup: () => {
      menu.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onAway);
      document.removeEventListener("scroll", onScroll, true);
      el?.setAttribute("aria-expanded", "false");
      opts.onClose?.();
    },
  };
  opts.onOpen?.(menu);
  menu.querySelector(".menu-item")?.focus({ preventScroll: true });
  return menu;
}

/**
 * Put a menu under its anchor (or at a point), flipping above when there's no
 * room below and keeping it inside the window.
 * @param {HTMLElement} menu The menu, already in the page.
 * @param {DOMRect|null} rect The anchor's box, or null for a point.
 * @param {{x: number, y: number}|null} point The point, when there's no anchor.
 * @returns {void}
 */
function place(menu, rect, point) {
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const maxX = window.innerWidth - w - EDGE;
  const maxY = window.innerHeight - h - EDGE;
  const top = rect ? rect.top : point.y;
  const bottom = rect ? rect.bottom + 2 : point.y;
  let x = rect ? rect.right - w : point.x;
  let y = bottom;
  if (y > maxY) y = top - h - 2 >= EDGE ? top - h - 2 : maxY;
  x = Math.max(EDGE, Math.min(x, maxX));
  y = Math.max(EDGE, y);
  menu.style.left = `${Math.round(x)}px`;
  menu.style.top = `${Math.round(y)}px`;
}

/**
 * Close the floating menu, if one is open.
 * @param {{focus?: boolean}} [opts] Whether to give focus back to the element
 *   it hung from (default yes; no when the click went somewhere else).
 * @returns {boolean} True if a menu was open.
 */
export function closeFloatingMenu({ focus = true } = {}) {
  if (!open) return false;
  const { menu, anchor, refind, cleanup } = open;
  open = null;
  const hadFocus = menu.contains(document.activeElement);
  menu.remove();
  cleanup();
  if (focus && hadFocus) {
    // A redraw while the menu was open replaces the element it hung from;
    // focus goes to the one drawn in its place.
    const target = anchor?.isConnected ? anchor : refind?.();
    target?.focus({ preventScroll: true });
  }
  return true;
}

/**
 * How to find an element again after a redraw has replaced it: the element
 * with the same first class, in the same group and on the same tab.
 * @param {HTMLElement} el The element.
 * @returns {() => HTMLElement|null}
 */
function refinder(el) {
  const cls = el.classList[0];
  if (!cls) return () => null;
  const groupId = el.closest("[data-group-id]")?.dataset.groupId;
  const tabId = el.closest("[data-tab-id]")?.dataset.tabId;
  return () => [...document.getElementsByClassName(cls)].find((c) =>
    c.closest("[data-group-id]")?.dataset.groupId === groupId &&
    c.closest("[data-tab-id]")?.dataset.tabId === tabId) ?? null;
}
