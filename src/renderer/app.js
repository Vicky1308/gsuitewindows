"use strict";
/* global suite */
const $ = sel => document.querySelector(sel);
let state = null;
let settingsOpen = false;
let tooltipEl = null;

const ICONS = {
  up: '<svg viewBox="0 0 24 24"><path d="M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg>',
  del: '<svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/></svg>'
};

// ---------- icon with graceful fallback (cached favicon -> catalog icon -> letter) ----------
function iconEl(svc) {
  const letter = () => {
    const d = document.createElement("div");
    d.className = "letter";
    d.style.background = svc.color || "#5f6368";
    d.textContent = (svc.name || "?").trim()[0].toUpperCase();
    return d;
  };
  const candidates = [svc.icon, svc.fallbackIcon].filter((v, i, a) => v && a.indexOf(v) === i);
  if (!candidates.length) return letter();
  const img = document.createElement("img");
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  let i = 0;
  img.onerror = () => {
    i++;
    if (i < candidates.length) img.src = candidates[i];
    else img.replaceWith(letter());
  };
  img.src = candidates[0];
  return img;
}

const svcById = id => state.services.find(s => s.id === id);

// ---------- sidebar ----------
function renderSidebar() {
  document.body.classList.toggle("sidebar-collapsed", !!state.sidebarCollapsed);
  document.body.classList.toggle("sidebar-expanded", !!state.sidebarExpanded);
  hideTooltip();

  const list = $("#service-list");
  list.textContent = "";
  for (const id of state.visible) {
    const svc = svcById(id);
    if (!svc) continue;
    const vs = state.views[id];
    const b = document.createElement("button");
    b.className = "svc" + (id === state.active ? " active" : "") + (vs ? " loaded" : "");
    b.dataset.id = id;
    b.appendChild(iconEl(svc));
    const lbl = document.createElement("span");
    lbl.className = "svc-label";
    lbl.textContent = svc.name;
    b.appendChild(lbl);
    if (vs && vs.badge) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = vs.badge > 99 ? "99+" : String(vs.badge);
      b.appendChild(badge);
    }
    b.addEventListener("click", () => { closeSettings(); suite.switchTo(id); });
    b.addEventListener("contextmenu", e => { e.preventDefault(); suite.serviceMenu(id); });
    b.addEventListener("mouseenter", () => { if (!state.sidebarExpanded && !state.sidebarCollapsed) showTooltip(b, svc.name); });
    b.addEventListener("mouseleave", hideTooltip);
    list.appendChild(b);
  }
}
function showTooltip(anchor, text) {
  hideTooltip();
  tooltipEl = document.createElement("div");
  tooltipEl.className = "tooltip";
  tooltipEl.textContent = text;
  document.body.appendChild(tooltipEl);
  const r = anchor.getBoundingClientRect();
  tooltipEl.style.top = `${r.top + r.height / 2 - tooltipEl.offsetHeight / 2}px`;
}
function hideTooltip() { if (tooltipEl) { tooltipEl.remove(); tooltipEl = null; } }

function updateBadge(id) {
  const btn = document.querySelector(`.svc[data-id="${CSS.escape(id)}"]`);
  if (!btn) return;
  const vs = state.views[id];
  btn.classList.toggle("loaded", !!vs);
  let badge = btn.querySelector(".badge");
  const n = vs ? vs.badge : 0;
  if (!n) { if (badge) badge.remove(); return; }
  if (!badge) { badge = document.createElement("span"); badge.className = "badge"; btn.appendChild(badge); }
  badge.textContent = n > 99 ? "99+" : String(n);
}

// ---------- top bar (app-only identity, no URLs) & error panel ----------
let renderedHeaderKey = "";
function renderChrome() {
  const svc = svcById(state.active);
  const vs = state.views[state.active];

  const appName = settingsOpen ? "Settings" : (svc?.name || "Google Suite");
  $("#app-name").textContent = appName;

  const headerKey = settingsOpen ? "__settings__" : `${svc?.id || ""}:${svc?.icon || ""}`;
  if (headerKey !== renderedHeaderKey) {
    renderedHeaderKey = headerKey;
    const slot = $("#app-icon");
    slot.textContent = "";
    if (settingsOpen) slot.innerHTML = ICONS.gear;
    else if (svc) slot.appendChild(iconEl(svc));
  }

  $("#btn-back").disabled = settingsOpen || !vs?.canBack;
  $("#btn-forward").disabled = settingsOpen || !vs?.canFwd;
  $("#btn-reload").disabled = settingsOpen || !svc;
  $("#btn-home").disabled = settingsOpen || !svc;
  document.body.classList.toggle("loading", !settingsOpen && !!vs?.loading);

  const failed = vs?.failed;
  $("#error-panel").hidden = !failed || settingsOpen;
  if (failed) {
    $("#err-title").textContent = `${svc?.name || "App"} couldn't connect`;
    $("#err-desc").textContent = navigator.onLine
      ? `${failed.description} (${failed.code})`
      : "You appear to be offline. Check your connection and try again.";
  }
}

// ---------- settings ----------
let draft = null;
function openSettings() {
  settingsOpen = true;
  draft = {
    order: [...state.order],
    enabled: Object.fromEntries(state.services.map(s => [s.id, s.enabled])),
    custom: state.services.filter(s => s.custom).map(s => ({ id: s.id, name: s.name, url: s.url })),
    hideToTray: state.settings.hideToTray,
    restoreLastUrls: state.settings.restoreLastUrls
  };
  $("#opt-tray").checked = draft.hideToTray;
  $("#opt-restore").checked = draft.restoreLastUrls;
  renderServiceSettings();
  $("#settings-panel").hidden = false;
  $("#btn-settings").classList.add("on");
  suite.setOverlay(true);
  renderChrome();
}
function closeSettings() {
  if (!settingsOpen) return;
  settingsOpen = false;
  $("#settings-panel").hidden = true;
  $("#btn-settings").classList.remove("on");
  suite.setOverlay(false);
  renderChrome();
}
async function commit() {
  state = await suite.saveSettings(draft);
  renderAll();
}
function hostLabel(url) {
  try { return new URL(url).hostname; } catch { return ""; }
}
function renderServiceSettings() {
  const ul = $("#service-settings");
  ul.textContent = "";
  draft.order.forEach((id, idx) => {
    const svc = svcById(id) || draft.custom.find(c => c.id === id);
    if (!svc) return;
    const li = document.createElement("li");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = draft.enabled[id] !== false;
    cb.addEventListener("change", () => { draft.enabled[id] = cb.checked; commit(); });
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = svc.name;
    if (svc.custom) { const sm = document.createElement("small"); sm.textContent = hostLabel(svc.url); name.appendChild(sm); }
    const mk = (html, title, fn, disabled) => {
      const b = document.createElement("button");
      b.className = "icon-btn mini"; b.innerHTML = html; b.title = title; b.disabled = !!disabled;
      b.addEventListener("click", fn);
      return b;
    };
    const move = d => () => {
      const j = idx + d;
      [draft.order[idx], draft.order[j]] = [draft.order[j], draft.order[idx]];
      renderServiceSettings(); commit();
    };
    li.append(cb, iconEl(svc.icon !== undefined ? svc : { ...svc, color: "#5f6368" }), name,
      mk(ICONS.up, "Move up", move(-1), idx === 0),
      mk(ICONS.down, "Move down", move(1), idx === draft.order.length - 1));
    if (svc.custom) {
      li.append(mk(ICONS.del, "Remove", () => {
        draft.custom = draft.custom.filter(c => c.id !== id);
        draft.order = draft.order.filter(o => o !== id);
        renderServiceSettings(); commit();
      }));
    }
    ul.appendChild(li);
  });
}

// ---------- wiring ----------
function renderAll() {
  document.body.classList.toggle("fullscreen", !!state.fullscreen);
  renderSidebar();
  renderChrome();
}

async function init() {
  state = await suite.getState();
  document.body.classList.add(state.platform);
  renderAll();

  suite.onState(s => {
    state = s;
    renderAll();
    if (settingsOpen) {
      draft.enabled = Object.fromEntries(state.services.map(x => [x.id, x.enabled]));
      draft.order = [...state.order];
      renderServiceSettings();
    }
  });
  suite.onViewState((id, vs) => {
    if (vs) state.views[id] = vs; else delete state.views[id];
    updateBadge(id);
    if (id === state.active) renderChrome();
  });
  suite.onFullscreen(fs => document.body.classList.toggle("fullscreen", fs));

  $("#btn-sidebar").onclick = () => suite.toggleSidebar();
  $("#btn-sidebar-expand").onclick = () => suite.toggleSidebarExpand();
  $("#btn-back").onclick = () => suite.nav("back");
  $("#btn-forward").onclick = () => suite.nav("forward");
  $("#btn-reload").onclick = () => suite.nav(document.body.classList.contains("loading") ? "stop" : "reload");
  $("#btn-home").onclick = () => { closeSettings(); suite.nav("home"); };
  $("#err-retry").onclick = () => suite.nav("reload");
  $("#err-home").onclick = () => suite.nav("home");
  $("#btn-settings").onclick = () => (settingsOpen ? closeSettings() : openSettings());
  $("#settings-close").onclick = closeSettings;
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeSettings(); });
  $("#opt-tray").onchange = e => { draft.hideToTray = e.target.checked; commit(); };
  $("#opt-restore").onchange = e => { draft.restoreLastUrls = e.target.checked; commit(); };
  $("#btn-clear").onclick = async () => { if (await suite.clearData()) closeSettings(); };
  $("#custom-form").addEventListener("submit", e => {
    e.preventDefault();
    const name = $("#custom-name").value.trim();
    const url = $("#custom-url").value.trim();
    if (!name || !/^https:\/\//i.test(url)) return;
    const id = "custom-" + Date.now().toString(36);
    draft.custom.push({ id, name, url });
    draft.order.push(id);
    draft.enabled[id] = true;
    $("#custom-name").value = ""; $("#custom-url").value = "";
    commit().then(renderServiceSettings);
  });
  window.addEventListener("online", renderChrome);
  window.addEventListener("offline", renderChrome);
}
init();
