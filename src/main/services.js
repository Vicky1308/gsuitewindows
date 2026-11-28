"use strict";
// Catalog of Google services hosted by the app.
// `match` entries route URLs to a service: { host, path? } â€” the most specific
// (longest path prefix) match wins. Mirrors the host allow-listing approach in
// ytmdesktop's YTMViewManager, generalised to many services.

const ICON = name => `https://www.gstatic.com/images/branding/product/2x/${name}_48dp.png`;

const SERVICES = [
  { id: "gmail", name: "Gmail", url: "https://mail.google.com/mail/u/0/", icon: ICON("gmail_2020q4"), color: "#EA4335",
    match: [{ host: "mail.google.com" }] },
  { id: "calendar", name: "Calendar", url: "https://calendar.google.com/calendar/u/0/r", icon: ICON("calendar_2020q4"), color: "#4285F4",
    match: [{ host: "calendar.google.com" }] },
  { id: "drive", name: "Drive", url: "https://drive.google.com/drive/my-drive", icon: ICON("drive_2020q4"), color: "#FBBC04",
    match: [{ host: "drive.google.com" }] },
  { id: "docs", name: "Docs", url: "https://docs.google.com/document/u/0/", icon: ICON("docs_2020q4"), color: "#4285F4",
    match: [{ host: "docs.google.com", path: "/document" }, { host: "docs.google.com", path: "/" }] },
  { id: "sheets", name: "Sheets", url: "https://docs.google.com/spreadsheets/u/0/", icon: ICON("sheets_2020q4"), color: "#34A853",
    match: [{ host: "docs.google.com", path: "/spreadsheets" }, { host: "sheets.google.com" }] },
  { id: "slides", name: "Slides", url: "https://docs.google.com/presentation/u/0/", icon: ICON("slides_2020q4"), color: "#FBBC04",
    match: [{ host: "docs.google.com", path: "/presentation" }, { host: "slides.google.com" }] },
  { id: "forms", name: "Forms", url: "https://docs.google.com/forms/u/0/", icon: ICON("forms_2020q4"), color: "#7248B9",
    match: [{ host: "docs.google.com", path: "/forms" }], enabled: false },
  { id: "keep", name: "Keep", url: "https://keep.google.com/", icon: ICON("keep_2020q4"), color: "#FBBC04",
    match: [{ host: "keep.google.com" }] },
  { id: "tasks", name: "Tasks", url: "https://tasks.google.com/tasks/", icon: ICON("tasks"), color: "#4285F4",
    match: [{ host: "tasks.google.com" }], enabled: false },
  { id: "meet", name: "Meet", url: "https://meet.google.com/", icon: ICON("meet_2020q4"), color: "#00897B", media: true,
    match: [{ host: "meet.google.com" }] },
  { id: "chat", name: "Chat", url: "https://chat.google.com/", icon: ICON("chat_2020q4"), color: "#34A853",
    match: [{ host: "chat.google.com" }, { host: "mail.google.com", path: "/chat" }] },
  { id: "photos", name: "Photos", url: "https://photos.google.com/", icon: ICON("photos"), color: "#EA4335",
    match: [{ host: "photos.google.com" }] },
  { id: "contacts", name: "Contacts", url: "https://contacts.google.com/", icon: ICON("contacts_2022"), color: "#4285F4",
    match: [{ host: "contacts.google.com" }], enabled: false },
  { id: "maps", name: "Maps", url: "https://www.google.com/maps", icon: ICON("maps"), color: "#34A853",
    match: [{ host: "www.google.com", path: "/maps" }, { host: "maps.google.com" }] },
  { id: "youtube", name: "YouTube", url: "https://www.youtube.com/", icon: "https://www.youtube.com/favicon.ico", color: "#FF0000", media: true,
    match: [{ host: "www.youtube.com" }, { host: "youtube.com" }, { host: "m.youtube.com" }, { host: "youtu.be" }] },
  { id: "ytmusic", name: "YouTube Music", url: "https://music.youtube.com/", icon: "https://music.youtube.com/img/favicon_144.png", color: "#FF0000", media: true,
    match: [{ host: "music.youtube.com" }] },
  { id: "gemini", name: "Gemini", url: "https://gemini.google.com/app", icon: "https://www.gstatic.com/lamda/images/gemini_sparkle_v002_d4735304ff6292a690345.svg", color: "#8E75FF",
    match: [{ host: "gemini.google.com" }] },
  { id: "translate", name: "Translate", url: "https://translate.google.com/", icon: ICON("translate"), color: "#4285F4",
    match: [{ host: "translate.google.com" }], enabled: false },
  { id: "news", name: "News", url: "https://news.google.com/", icon: ICON("google_news"), color: "#4285F4",
    match: [{ host: "news.google.com" }], enabled: false },
  { id: "search", name: "Search", url: "https://www.google.com/", icon: ICON("googleg"), color: "#4285F4",
    match: [{ host: "www.google.com", path: "/" }] },
  { id: "account", name: "Google Account", url: "https://myaccount.google.com/", icon: ICON("googleg"), color: "#5F6368",
    match: [{ host: "myaccount.google.com" }], enabled: false }
];

// Domains that are considered first-party and may load inside any service view
// (sign-in, consent, static assets, user content). Navigation to anything else
// is handed to the system browser â€” same policy ytmdesktop applies.
const TRUSTED_SUFFIXES = [
  "google.com", "youtube.com", "youtu.be", "gstatic.com", "googleusercontent.com", "ggpht.com",
  "googleapis.com", "googlevideo.com", "ytimg.com", "withgoogle.com", "googleblog.com", "goo.gl", "g.co", "blogger.com"
];
// Country-code Google domains (accounts.google.co.in etc.) â€” ytmdesktop keeps a
// full list from google.com/supported_domains; a pattern is equivalent here.
const GOOGLE_CC = /(^|\.)google\.(com?\.)?[a-z]{2,3}$/i;

function isTrustedHost(hostname) {
  hostname = hostname.toLowerCase();
  return TRUSTED_SUFFIXES.some(s => hostname === s || hostname.endsWith("." + s)) || GOOGLE_CC.test(hostname);
}

function isTrustedUrl(urlString, extraHosts = []) {
  try {
    const u = new URL(urlString);
    if (u.protocol === "about:" || u.protocol === "blob:" || u.protocol === "data:") return true;
    if (u.protocol !== "https:") return false;
    return isTrustedHost(u.hostname) || extraHosts.includes(u.hostname.toLowerCase());
  } catch { return false; }
}

// Returns the id of the service that owns a URL, or null.
function matchService(urlString, services) {
  let u;
  try { u = new URL(urlString); } catch { return null; }
  const host = u.hostname.toLowerCase();
  let best = null, bestLen = -1;
  for (const s of services) {
    for (const m of s.match || []) {
      if (m.host !== host) continue;
      const p = m.path || "";
      if (p && !u.pathname.startsWith(p)) continue;
      // Exact "/" path on www.google.com should only capture the search pages
      if (p === "/" && host === "www.google.com" && !/^\/($|search|webhp|\?)/.test(u.pathname)) continue;
      if (p.length > bestLen) { best = s.id; bestLen = p.length; }
    }
  }
  return best;
}

module.exports = { SERVICES, isTrustedHost, isTrustedUrl, matchService };
