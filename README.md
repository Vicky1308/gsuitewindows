# Google Suite Desktop

A standalone desktop app that hosts **all Google services in one window**:
Gmail, Calendar, Drive, Docs, Sheets, Slides, Forms, Keep, Tasks, Meet, Chat,
Photos, Contacts, Maps, YouTube, YouTube Music, Gemini, Translate, News, Search
and Google Account, plus any custom HTTPS app you add.

Its architecture is modelled on [ytmdesktop](https://github.com/ytmdesktop/ytmdesktop)
(see `ANALYSIS.md` in the conversation artifacts), widened from one service to many.

## Run

```powershell
npm.cmd install
npm.cmd start          # or: npx.cmd electron .
npx.cmd electron . --hidden   # start minimised to tray
```

## Features

- **One sign-in for everything.** All apps share one persistent session (`persist:google-suite`).
- **Sidebar with every app.** Unread badges are read from page titles (e.g. Gmail `Inbox (3)`), and the total shows on the taskbar and tray.
- **Opens each link in the right app.** A Docs link clicked in Gmail opens in the Docs view. Script popups such as Gmail compose pop-out, OAuth and print stay as real child windows. Links to non-Google sites open in your default browser.
- **Meet works.** Camera, mic, screen share (system picker) and notifications are allowed for Google origins only.
- **Lazy loading.** An app loads only the first time you open it. Right-click its icon → *Unload* to free its memory.
- Remembers the last page in each app, the zoom level per app, and the window size and position.
- Frameless window with native caption buttons, follows the system light/dark theme, single instance, minimise to tray.
- `mailto:` links open Gmail compose. Sign-in through third-party SSO providers (Workspace SAML) is supported.
- Crashed views are recreated automatically.

## Layout

```
src/main/main.js      main process: window, views, routing, permissions, tray, IPC
src/main/services.js  service catalog, URL→service router, trusted-domain policy
src/main/preload.js   contextBridge API for the shell UI only
src/renderer/         shell UI (sidebar, top bar, settings) — plain HTML/CSS/JS, no build step
```

## Security notes

- Google views run `sandbox: true` and `contextIsolation: true`, with **no preload** and no Node access.
- The shell has a strict CSP. `<webview>` attachment is blocked globally.
- The user agent drops the `Electron/x` token so Google sign-in treats the app as Chrome. ytmdesktop doesn't do this. I added it because some Google services refuse embedded browsers.
