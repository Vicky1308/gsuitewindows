"use strict";
// Google Suite Desktop — main process.
//
// Architecture (reverse-engineered from ytmdesktop and generalised):
//   * One frameless BrowserWindow with a native title-bar overlay hosts a local
//     "shell" UI (sidebar + top bar)               -> ytmdesktop: main window + titlebar renderer
//   * Every Google service lives in its own sandboxed WebContentsView laid out
//     over the shell's content area                  -> ytmdesktop: AppView / YTMViewManager
//   * All views share ONE persistent session partition, so a single Google
//     sign-in is shared by every service             -> ytmdesktop: "persist:ytmview"
//   * Navigation is allow-listed to Google domains; foreign links go to the
//     system browser                                 -> ytmdesktop: isPreventedNavOrRedirect()
//   * Crashed renderers are recreated automatically  -> ytmdesktop: AppView autoRecreate
//   * Single instance lock, tray, hide-to-tray, window-state persistence.

const {
  app, BrowserWindow, WebContentsView, ipcMain, session, shell, Menu, Tray,
  nativeImage, nativeTheme, dialog, desktopCapturer, clipboard
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const zlib = require("node:zlib");
const { SERVICES, isTrustedUrl, matchService } = require("./services");

const PARTITION = "persist:google-suite";
const SIDEBAR_RAIL_W = 60;
const SIDEBAR_EXPANDED_W = 200;
const TOPBAR_H = 40;
const APP_NAME = "Google Suite";

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  if (process.platform === "win32") app.setAppUserModelId("com.googlesuite.desktop");

  // Google refuses sign-in from browsers it flags as embedded; drop the
  // Electron/app tokens so the views present as regular Chrome.
  const cleanUA = ua => ua.replace(/\s*Electron\/\S+/i, "").replace(/\s*google-suite-desktop\/\S+/i, "");
  app.userAgentFallback = cleanUA(app.userAgentFallback);

  //#region Config ------------------------------------------------------------
  const CONFIG_PATH = () => path.join(app.getPath("userData"), "config.json");
  const DEFAULT_CONFIG = {
    order: SERVICES.map(s => s.id),
    enabled: Object.fromEntries(SERVICES.map(s => [s.id, s.enabled !== false])),
    custom: [],
    active: "gmail",
    lastUrls: {},
    zoom: {},
    icons: {},
    bounds: null,
    maximized: false,
    hideToTray: true,
    restoreLastUrls: true,
    sidebarCollapsed: false,
    sidebarExpanded: false
  };
  let config = loadConfig();
  function loadConfig() {
    let c = {};
    try { c = JSON.parse(fs.readFileSync(CONFIG_PATH(), "utf8")); } catch { /* first run */ }
    const merged = { ...structuredClone(DEFAULT_CONFIG), ...c };
    merged.enabled = { ...DEFAULT_CONFIG.enabled, ...(c.enabled || {}) };
    return merged;
  }
  let saveTimer = null;
  function saveConfig(now = false) {
    clearTimeout(saveTimer);
    const write = () => {
      try {
        fs.mkdirSync(path.dirname(CONFIG_PATH()), { recursive: true });
        fs.writeFileSync(CONFIG_PATH(), JSON.stringify(config, null, 2));
      } catch (e) { console.error("Failed to save config", e); }
    };
    if (now) write(); else saveTimer = setTimeout(write, 400);
  }
  //#endregion

  //#region Service catalog helpers -------------------------------------------
  function allServices() {
    const custom = (config.custom || []).map(c => {
      const u = new URL(c.url);
      return {
        id: c.id, name: c.name, url: c.url, color: "#5F6368", custom: true, icon: null,
        match: [{ host: u.hostname.toLowerCase(), path: u.pathname === "/" ? "" : u.pathname }]
      };
    });
    return [...SERVICES, ...custom];
  }
  const getService = id => allServices().find(s => s.id === id);
  function normaliseOrder() {
    const ids = allServices().map(s => s.id);
    config.order = [...config.order.filter(id => ids.includes(id)), ...ids.filter(id => !config.order.includes(id))];
  }
  normaliseOrder();
  const visibleIds = () => config.order.filter(id => config.enabled[id] !== false && getService(id));
  const extraHosts = () => (config.custom || []).map(c => { try { return new URL(c.url).hostname.toLowerCase(); } catch { return ""; } });
  const trusted = url => isTrustedUrl(url, extraHosts());
  //#endregion

  let win = null;
  let tray = null;
  let quitting = false;
  let overlayOpen = false;
  let fullscreenId = null;
  /** @type {Map<string, {view: WebContentsView, state: object}>} */
  const views = new Map();
  let ses = null;

  //#region Icons (generated so the app ships with no binary assets) ----------
  function encodePNG(size, rgba) {
    const crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type), data]);
      const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
      return Buffer.concat([len, td, c]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    const raw = Buffer.alloc((size * 4 + 1) * size);
    for (let y = 0; y < size; y++) {
      raw[y * (size * 4 + 1)] = 0;
      rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
    }
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))
    ]);
  }
  function makeRingIcon(size) {
    const buf = Buffer.alloc(size * size * 4);
    const c = size / 2, rO = size * 0.47, rI = size * 0.25;
    const colors = { blue: [66, 133, 244], green: [52, 168, 83], yellow: [251, 188, 4], red: [234, 67, 53] };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - c, dy = y + 0.5 - c, d = Math.hypot(dx, dy);
      const a = Math.max(0, Math.min(1, Math.min(rO - d, d - rI) + 0.5));
      if (a <= 0) continue;
      const deg = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      const col = deg < 45 || deg >= 315 ? colors.blue : deg < 135 ? colors.green : deg < 225 ? colors.yellow : colors.red;
      const i = (y * size + x) * 4;
      buf[i] = col[0]; buf[i + 1] = col[1]; buf[i + 2] = col[2]; buf[i + 3] = Math.round(a * 255);
    }
    return nativeImage.createFromBuffer(encodePNG(size, buf));
  }
  const ICO_FILE = path.join(__dirname, "..", "..", "assets", "app.ico");
  const appWindowIcon = () => (process.platform === "win32" && fs.existsSync(ICO_FILE)) ? ICO_FILE : makeRingIcon(256);
  function makeDotIcon(size = 16) {
    const buf = Buffer.alloc(size * size * 4);
    const c = size / 2, r = size * 0.45;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const a = Math.max(0, Math.min(1, r - Math.hypot(x + 0.5 - c, y + 0.5 - c) + 0.5));
      const i = (y * size + x) * 4;
      buf[i] = 217; buf[i + 1] = 48; buf[i + 2] = 37; buf[i + 3] = Math.round(a * 255);
    }
    return nativeImage.createFromBuffer(encodePNG(size, buf));
  }
  //#endregion

  //#region Theme ---------------------------------------------------------------
  const themeColors = () => nativeTheme.shouldUseDarkColors
    ? { bg: "#1f1f1f", fg: "#e3e3e3" }
    : { bg: "#f3f6fc", fg: "#1f1f1f" };
  function applyTitleBarTheme() {
    if (!win || process.platform === "darwin") return;
    const t = themeColors();
    try { win.setTitleBarOverlay({ color: t.bg, symbolColor: t.fg, height: TOPBAR_H }); } catch { /* not supported */ }
    win.setBackgroundColor(t.bg);
  }
  //#endregion

  //#region Session / permissions ------------------------------------------------
  function setupSession() {
    ses = session.fromPartition(PARTITION);
    ses.setUserAgent(cleanUA(ses.getUserAgent()));

    // Same model as ytmdesktop's permission handlers, widened for Meet (camera,
    // mic, screen share), Gmail/Chat notifications, Maps geolocation, Docs clipboard.
    const ALLOWED = new Set([
      "media", "notifications", "fullscreen", "clipboard-read", "clipboard-sanitized-write",
      "display-capture", "geolocation", "speaker-selection", "window-management", "pointerLock", "keyboardLock"
    ]);
    ses.setPermissionRequestHandler((wc, permission, cb, details) => {
      cb(ALLOWED.has(permission) && trusted(details.requestingUrl || wc.getURL()));
    });
    ses.setPermissionCheckHandler((wc, permission, origin) => ALLOWED.has(permission) && trusted(origin || ""));
    ses.setDisplayMediaRequestHandler((_req, cb) => {
      desktopCapturer.getSources({ types: ["screen", "window"] })
        .then(sources => cb(sources.length ? { video: sources[0] } : {}))
        .catch(() => cb({}));
    }, { useSystemPicker: true });
  }
  //#endregion

  //#region External link handling ----------------------------------------------
  function handleExternal(url) {
    if (/^mailto:/i.test(url) && config.enabled.gmail !== false) {
      openInService("gmail", `https://mail.google.com/mail/?extsrc=mailto&url=${encodeURIComponent(url)}`);
      return;
    }
    if (/^(https?|mailto|tel):/i.test(url)) shell.openExternal(url);
  }
  function openInService(id, url) {
    const svc = getService(id);
    if (!svc || config.enabled[id] === false) return openPopupWindow(url);
    const existing = views.get(id);
    if (!existing) createView(svc, url);
    else if (existing.view.webContents.getURL() !== url) { existing.state.failed = null; existing.view.webContents.loadURL(url); }
    switchTo(id);
    showWindow();
  }
  function popupOptions() {
    const t = themeColors();
    return {
      width: 1100, height: 800, autoHideMenuBar: true, backgroundColor: t.bg, icon: appWindowIcon(),
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true }
    };
  }
  function openPopupWindow(url) {
    if (!trusted(url)) return handleExternal(url);
    const w = new BrowserWindow(popupOptions());
    harden(w.webContents, null);
    w.loadURL(url);
  }
  //#endregion

  //#region Hardening / navigation policy (applies to views and popups) -------
  function harden(wc, ownerId) {
    let ssoFlow = false; // allow third-party IdPs (Workspace SAML SSO) after leaving accounts.google.*

    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!url || url === "about:blank" || url.startsWith("blob:")) return { action: "allow", overrideBrowserWindowOptions: popupOptions() };
      if (!/^https?:/i.test(url)) { handleExternal(url); return { action: "deny" }; }
      const target = matchService(url, allServices().filter(s => config.enabled[s.id] !== false));
      const isTab = disposition === "foreground-tab" || disposition === "background-tab" || disposition === "default";
      // Links opened as "new tab" route to the owning service's view (e.g. a Doc
      // link in Gmail opens in the Docs view). Script popups (compose pop-out,
      // OAuth, print) stay real child windows so window.opener keeps working.
      if (isTab && target && target !== ownerId) {
        setImmediate(() => openInService(target, url));
        return { action: "deny" };
      }
      if (trusted(url)) return { action: "allow", overrideBrowserWindowOptions: popupOptions() };
      handleExternal(url);
      return { action: "deny" };
    });
    wc.on("did-create-window", child => harden(child.webContents, ownerId));

    const guard = event => {
      const url = event.url;
      if (!event.isMainFrame) return;
      if (trusted(url)) { ssoFlow = false; return; }
      let fromHost = "";
      try { fromHost = new URL(wc.getURL()).hostname; } catch { /* empty */ }
      if (/^https:/i.test(url) && (ssoFlow || /^accounts\.google\./.test(fromHost))) { ssoFlow = true; return; }
      event.preventDefault();
      handleExternal(url);
    };
    wc.on("will-navigate", guard);
    wc.on("will-redirect", guard);
    wc.on("will-attach-webview", e => e.preventDefault());

    wc.on("will-prevent-unload", event => {
      const parent = BrowserWindow.fromWebContents(wc) || win;
      const choice = dialog.showMessageBoxSync(parent, {
        type: "question", buttons: ["Leave", "Stay"], title: "Leave site?",
        message: "Changes you made may not be saved.", defaultId: 0, cancelId: 1
      });
      if (choice === 0) event.preventDefault();
    });

    wc.on("context-menu", (_e, params) => buildContextMenu(wc, params).popup());
    wc.on("before-input-event", (event, input) => { if (handleShortcut(input, wc)) event.preventDefault(); });
  }

  function buildContextMenu(wc, params) {
    const t = [];
    const sep = () => { if (t.length && t[t.length - 1].type !== "separator") t.push({ type: "separator" }); };
    if (params.misspelledWord) {
      for (const s of params.dictionarySuggestions.slice(0, 5)) t.push({ label: s, click: () => wc.replaceMisspelling(s) });
      t.push({ label: "Add to dictionary", click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
      sep();
    }
    if (params.linkURL) {
      t.push({ label: "Open link in new window", click: () => openPopupWindow(params.linkURL) });
      t.push({ label: "Open link in browser", click: () => shell.openExternal(params.linkURL) });
      t.push({ label: "Copy link address", click: () => clipboard.writeText(params.linkURL) });
      sep();
    }
    if (params.hasImageContents && params.srcURL) {
      t.push({ label: "Copy image", click: () => wc.copyImageAt(params.x, params.y) });
      t.push({ label: "Open image in browser", click: () => shell.openExternal(params.srcURL) });
      sep();
    }
    if (params.isEditable) {
      t.push({ role: "undo", enabled: params.editFlags.canUndo }, { role: "redo", enabled: params.editFlags.canRedo }, { type: "separator" },
        { role: "cut", enabled: params.editFlags.canCut }, { role: "copy", enabled: params.editFlags.canCopy },
        { role: "paste", enabled: params.editFlags.canPaste }, { role: "selectAll", enabled: params.editFlags.canSelectAll });
      sep();
    } else if (params.selectionText) {
      const text = params.selectionText.trim();
      t.push({ role: "copy" });
      t.push({ label: `Search Google for “${text.length > 24 ? text.slice(0, 24) + "…" : text}”`,
        click: () => openInService("search", `https://www.google.com/search?q=${encodeURIComponent(text)}`) });
      sep();
    }
    if (!params.linkURL && !params.isEditable && !params.selectionText) {
      t.push({ label: "Back", enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() });
      t.push({ label: "Forward", enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() });
      t.push({ label: "Reload", click: () => wc.reload() });
      t.push({ label: "Copy page URL", click: () => clipboard.writeText(wc.getURL()) });
      t.push({ label: "Open page in browser", click: () => shell.openExternal(wc.getURL()) });
      sep();
    }
    t.push({ label: "Inspect", click: () => wc.inspectElement(params.x, params.y) });
    return Menu.buildFromTemplate(t);
  }

  function handleShortcut(input, wc) {
    if (input.type !== "keyDown") return false;
    const ctrl = input.control || input.meta;
    const key = input.key;
    const vis = visibleIds();
    const active = activeEntry();
    const target = active ? active.view.webContents : wc;
    if (ctrl && !input.shift && !input.alt && /^[1-9]$/.test(key)) {
      const idx = key === "9" ? vis.length - 1 : Number(key) - 1;
      if (vis[idx]) switchTo(vis[idx]);
      return true;
    }
    if (ctrl && key === "Tab") {
      const i = vis.indexOf(config.active);
      switchTo(vis[(i + (input.shift ? -1 : 1) + vis.length) % vis.length]);
      return true;
    }
    if (key === "F5" || (ctrl && !input.shift && key.toLowerCase() === "r")) {
      if (ctrl && key === "F5") target.reloadIgnoringCache(); else target.reload();
      return true;
    }
    if (input.alt && key === "ArrowLeft") { if (target.navigationHistory.canGoBack()) target.navigationHistory.goBack(); return true; }
    if (input.alt && key === "ArrowRight") { if (target.navigationHistory.canGoForward()) target.navigationHistory.goForward(); return true; }
    if (ctrl && (key === "=" || key === "+")) { zoom(0.1); return true; }
    if (ctrl && key === "-") { zoom(-0.1); return true; }
    if (ctrl && key === "0") { zoom(0); return true; }
    if (ctrl && key === "\\") { toggleSidebar(); return true; }
    if (key === "F12") { target.toggleDevTools(); return true; }
    if (key === "F11") { win.setFullScreen(!win.isFullScreen()); return true; }
    return false;
  }
  function toggleSidebar() {
    config.sidebarCollapsed = !config.sidebarCollapsed;
    saveConfig();
    layout();
    pushState();
  }
  function toggleSidebarExpand() {
    config.sidebarExpanded = !config.sidebarExpanded;
    config.sidebarCollapsed = false;
    saveConfig();
    layout();
    pushState();
  }
  function zoom(delta) {
    const e = activeEntry();
    if (!e) return;
    const wc = e.view.webContents;
    const next = delta === 0 ? 1 : Math.min(3, Math.max(0.3, Math.round((wc.getZoomFactor() + delta) * 10) / 10));
    wc.setZoomFactor(next);
    config.zoom[config.active] = next;
    saveConfig();
  }
  //#endregion

  //#region Service views -----------------------------------------------------------
  const activeEntry = () => views.get(config.active);

  function parseBadge(title) {
    const m = /\((\d[\d,]*)\+?\)/.exec(title || "");
    return m ? parseInt(m[1].replace(/,/g, ""), 10) : 0;
  }

  function createView(svc, initialUrl) {
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false,
        spellcheck: true, backgroundThrottling: !svc.media
      }
    });
    view.setBackgroundColor("#ffffff");
    view.setVisible(false);
    const entry = { view, state: { title: svc.name, url: "", loading: true, canBack: false, canFwd: false, badge: 0, failed: null } };
    views.set(svc.id, entry);
    win.contentView.addChildView(view);
    layout();

    const wc = view.webContents;
    harden(wc, svc.id);
    const push = () => sendToShell("view-state", svc.id, entry.state);
    const updateNav = () => {
      entry.state.url = wc.getURL();
      entry.state.canBack = wc.navigationHistory.canGoBack();
      entry.state.canFwd = wc.navigationHistory.canGoForward();
      if (matchService(entry.state.url, allServices()) === svc.id) {
        config.lastUrls[svc.id] = entry.state.url;
        saveConfig();
      }
      push();
    };

    wc.on("dom-ready", () => wc.setZoomFactor(config.zoom[svc.id] || 1));
    wc.on("did-start-loading", () => { entry.state.loading = true; push(); });
    wc.on("did-stop-loading", () => { entry.state.loading = false; push(); });
    wc.on("did-navigate", () => { entry.state.failed = null; updateNav(); refreshVisibility(); });
    wc.on("did-navigate-in-page", updateNav);
    wc.on("page-title-updated", (_e, title) => {
      entry.state.title = title;
      entry.state.badge = parseBadge(title);
      push();
      updateBadges();
      if (config.active === svc.id) updateWindowTitle();
    });
    wc.on("page-favicon-updated", (_e, favicons) => {
      const icon = favicons && favicons[0];
      if (icon && trusted(icon) && matchService(wc.getURL(), allServices()) === svc.id && config.icons[svc.id] !== icon) {
        config.icons[svc.id] = icon;
        saveConfig();
        pushState();
      }
    });
    wc.on("did-fail-load", (_e, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3 = aborted (normal during redirects)
      entry.state.failed = { code, description, url };
      entry.state.loading = false;
      push();
      refreshVisibility();
    });
    wc.on("enter-html-full-screen", () => { fullscreenId = svc.id; layout(); sendToShell("fullscreen", true); });
    wc.on("leave-html-full-screen", () => { fullscreenId = null; layout(); sendToShell("fullscreen", false); });
    wc.on("render-process-gone", (_e, details) => {
      // ytmdesktop-style auto recreate
      if (quitting || details.reason === "clean-exit") return;
      const url = wc.getURL();
      destroyView(svc.id);
      createView(svc, url);
      refreshVisibility();
    });

    let url = initialUrl || svc.url;
    const last = config.lastUrls[svc.id];
    if (!initialUrl && config.restoreLastUrls && last && matchService(last, allServices()) === svc.id) url = last;
    wc.loadURL(url).catch(() => { /* surfaced via did-fail-load */ });
    return entry;
  }

  function destroyView(id) {
    const e = views.get(id);
    if (!e) return;
    views.delete(id);
    try { win.contentView.removeChildView(e.view); } catch { /* already gone */ }
    try { if (!e.view.webContents.isDestroyed()) e.view.webContents.close(); } catch { /* empty */ }
    sendToShell("view-state", id, null);
    updateBadges();
  }

  const currentSidebarWidth = () =>
    config.sidebarCollapsed ? 0 : (config.sidebarExpanded ? SIDEBAR_EXPANDED_W : SIDEBAR_RAIL_W);

  function layout() {
    if (!win) return;
    const [w, h] = win.getContentSize();
    const sw = currentSidebarWidth();
    const normal = { x: sw, y: TOPBAR_H, width: Math.max(0, w - sw), height: Math.max(0, h - TOPBAR_H) };
    for (const [id, e] of views) e.view.setBounds(id === fullscreenId ? { x: 0, y: 0, width: w, height: h } : normal);
  }

  function refreshVisibility() {
    for (const [id, e] of views) e.view.setVisible(id === config.active && !overlayOpen && !e.state.failed);
  }

  function switchTo(id) {
    const svc = getService(id);
    if (!svc || config.enabled[id] === false) return;
    config.active = id;
    saveConfig();
    if (!views.has(id)) createView(svc);
    refreshVisibility();
    const e = views.get(id);
    if (!overlayOpen && win && win.isFocused()) e.view.webContents.focus();
    updateWindowTitle();
    pushState();
  }

  function updateWindowTitle() {
    const svc = getService(config.active);
    if (win && svc) win.setTitle(`${svc.name} — ${APP_NAME}`);
  }

  let lastBadgeTotal = -1;
  function updateBadges() {
    let total = 0;
    for (const [id, e] of views) if (config.enabled[id] !== false) total += e.state.badge || 0;
    if (total === lastBadgeTotal) return;
    lastBadgeTotal = total;
    if (tray) tray.setToolTip(total ? `${APP_NAME} — ${total} unread` : APP_NAME);
    if (process.platform === "win32" && win) win.setOverlayIcon(total ? makeDotIcon(16) : null, total ? `${total} unread` : "");
    else app.setBadgeCount(total);
  }
  //#endregion

  //#region Shell window -------------------------------------------------------------
  function sendToShell(channel, ...args) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
  }
  function buildState() {
    return {
      services: allServices().map(s => ({
        id: s.id, name: s.name, url: s.url, color: s.color, custom: !!s.custom,
        icon: config.icons[s.id] || s.icon, fallbackIcon: s.icon, enabled: config.enabled[s.id] !== false
      })),
      order: config.order,
      visible: visibleIds(),
      active: config.active,
      views: Object.fromEntries([...views].map(([id, e]) => [id, e.state])),
      settings: { hideToTray: config.hideToTray, restoreLastUrls: config.restoreLastUrls },
      sidebarCollapsed: !!config.sidebarCollapsed,
      sidebarExpanded: !!config.sidebarExpanded,
      platform: process.platform,
      fullscreen: !!fullscreenId
    };
  }
  function pushState() {
    sendToShell("state", buildState());
    rebuildTrayMenu();
  }

  function showWindow() {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function createWindow() {
    const t = themeColors();
    const b = config.bounds || {};
    win = new BrowserWindow({
      width: b.width || 1360, height: b.height || 860, x: b.x, y: b.y,
      minWidth: 720, minHeight: 480, show: false, title: APP_NAME,
      icon: appWindowIcon(), backgroundColor: t.bg,
      titleBarStyle: "hidden",
      ...(process.platform === "darwin"
        ? { trafficLightPosition: { x: 14, y: 12 } }
        : { titleBarOverlay: { color: t.bg, symbolColor: t.fg, height: TOPBAR_H } }),
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        sandbox: true, contextIsolation: true, nodeIntegration: false
      }
    });
    win.removeMenu();
    win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
    win.webContents.on("before-input-event", (event, input) => { if (handleShortcut(input, win.webContents)) event.preventDefault(); });
    win.webContents.setWindowOpenHandler(({ url }) => { handleExternal(url); return { action: "deny" }; });
    win.webContents.on("will-navigate", e => e.preventDefault());

    win.once("ready-to-show", () => {
      if (config.maximized) win.maximize();
      if (!process.argv.includes("--hidden")) win.show();
    });
    win.on("resize", layout);
    win.on("enter-full-screen", layout);
    win.on("leave-full-screen", layout);
    win.on("focus", () => { const e = activeEntry(); if (e && !overlayOpen) e.view.webContents.focus(); });
    const saveBounds = () => {
      if (!win || win.isDestroyed() || win.isFullScreen()) return;
      config.maximized = win.isMaximized();
      if (!config.maximized && !win.isMinimized()) config.bounds = win.getNormalBounds();
      saveConfig();
    };
    win.on("resized", saveBounds);
    win.on("moved", saveBounds);
    win.on("maximize", saveBounds);
    win.on("unmaximize", saveBounds);
    win.on("close", e => {
      saveBounds();
      if (config.hideToTray && !quitting) { e.preventDefault(); win.hide(); }
    });
    win.on("closed", () => { win = null; });
  }

  function rebuildTrayMenu() {
    if (!tray) return;
    const items = visibleIds().map(id => {
      const s = getService(id);
      const badge = views.get(id)?.state.badge;
      return { label: badge ? `${s.name} (${badge})` : s.name, click: () => { showWindow(); switchTo(id); } };
    });
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: `Show ${APP_NAME}`, click: showWindow },
      { type: "separator" },
      ...items,
      { type: "separator" },
      { label: "Quit", click: () => { quitting = true; app.quit(); } }
    ]));
  }
  function createTray() {
    tray = new Tray(makeRingIcon(32));
    tray.setToolTip(APP_NAME);
    tray.on("click", () => { if (win && win.isVisible() && win.isFocused()) win.hide(); else showWindow(); });
    rebuildTrayMenu();
  }
  //#endregion

  //#region IPC from shell -------------------------------------------------------------
  function registerIpc() {
    ipcMain.handle("shell:get-state", () => buildState());
    ipcMain.on("shell:switch", (_e, id) => switchTo(id));
    ipcMain.on("shell:toggle-sidebar", () => toggleSidebar());
    ipcMain.on("shell:toggle-sidebar-expand", () => toggleSidebarExpand());
    ipcMain.on("shell:overlay", (_e, open) => {
      overlayOpen = !!open;
      refreshVisibility();
      if (!overlayOpen) { const e = activeEntry(); if (e) e.view.webContents.focus(); }
    });
    ipcMain.on("shell:nav", (_e, action) => {
      const e = activeEntry();
      if (!e) return;
      const wc = e.view.webContents;
      const svc = getService(config.active);
      switch (action) {
        case "back": if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); break;
        case "forward": if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); break;
        case "reload": e.state.failed = null; wc.reload(); refreshVisibility(); break;
        case "stop": wc.stop(); break;
        case "home": e.state.failed = null; wc.loadURL(svc.url); refreshVisibility(); break;
        case "external": shell.openExternal(wc.getURL() || svc.url); break;
        case "copy-url": clipboard.writeText(wc.getURL()); break;
      }
    });
    ipcMain.on("shell:service-menu", (_e, id) => {
      const svc = getService(id);
      if (!svc) return;
      const loaded = views.has(id);
      Menu.buildFromTemplate([
        { label: `Open ${svc.name}`, click: () => switchTo(id) },
        { label: "Reload", enabled: loaded, click: () => views.get(id)?.view.webContents.reload() },
        { label: "Go to start page", click: () => openInService(id, svc.url) },
        { label: "Open in browser", click: () => shell.openExternal(views.get(id)?.view.webContents.getURL() || svc.url) },
        { type: "separator" },
        { label: "Unload (free memory)", enabled: loaded, click: () => {
          destroyView(id);
          if (config.active === id) { const other = visibleIds().find(v => views.has(v) && v !== id); if (other) switchTo(other); }
          pushState();
        } },
        { label: "Hide from sidebar", click: () => applySettings({ enabled: { ...config.enabled, [id]: false } }) }
      ]).popup({ window: win });
    });
    ipcMain.handle("shell:save-settings", (_e, s) => { applySettings(s); return buildState(); });
    ipcMain.handle("shell:clear-data", async () => {
      const { response } = await dialog.showMessageBox(win, {
        type: "warning", buttons: ["Sign out & clear", "Cancel"], defaultId: 1, cancelId: 1,
        title: "Clear all data", message: "Sign out of all Google accounts and delete cookies, cache and site data?"
      });
      if (response !== 0) return false;
      for (const id of [...views.keys()]) destroyView(id);
      await ses.clearStorageData();
      await ses.clearCache();
      config.lastUrls = {};
      saveConfig();
      switchTo(config.active);
      return true;
    });
  }

  function applySettings(s) {
    if (s.custom) {
      config.custom = s.custom.filter(c => { try { return new URL(c.url).protocol === "https:"; } catch { return false; } });
    }
    if (s.enabled) config.enabled = { ...config.enabled, ...s.enabled };
    if (Array.isArray(s.order)) config.order = s.order;
    if (typeof s.hideToTray === "boolean") config.hideToTray = s.hideToTray;
    if (typeof s.restoreLastUrls === "boolean") config.restoreLastUrls = s.restoreLastUrls;
    normaliseOrder();
    for (const id of [...views.keys()]) if (config.enabled[id] === false || !getService(id)) destroyView(id);
    saveConfig();
    const vis = visibleIds();
    if (!vis.includes(config.active)) config.active = vis[0] || null;
    if (config.active) switchTo(config.active); else pushState();
  }
  //#endregion

  //#region App lifecycle -------------------------------------------------------------
  app.on("second-instance", (_e, argv) => {
    showWindow();
    const url = argv.find(a => /^https:\/\//i.test(a));
    if (url) {
      const id = matchService(url, allServices());
      if (id) openInService(id, url); else openPopupWindow(url);
    }
  });
  app.on("web-contents-created", (_e, wc) => wc.on("will-attach-webview", ev => ev.preventDefault()));
  app.on("before-quit", () => { quitting = true; saveConfig(true); });
  app.on("activate", showWindow);
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

  app.whenReady().then(() => {
    setupSession();
    registerIpc();
    createWindow();
    createTray();
    nativeTheme.on("updated", () => { applyTitleBarTheme(); sendToShell("theme"); });
    win.webContents.once("did-finish-load", () => {
      const vis = visibleIds();
      switchTo(vis.includes(config.active) ? config.active : vis[0]);
    });
  });
  //#endregion
}
