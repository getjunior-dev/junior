# Junior.app — architecture

A native macOS window over the local junior daemon. Electron, because the
server is Node: nothing in `server/` or `core/` is ported.

## Decisions

- **The app attaches, it does not own.** The daemon (`server/index.ts`) keeps
  running when the app quits — live Claude sessions and jobs must survive
  closing a window. The app finds a running junior via `GET /api/health`
  (`{ app: 'junior', … }`) and loads it in a `BrowserWindow`.
- **If nothing is running, the app starts the bundled daemon**, detached, using
  the same path `junior start` uses: `<bundled node> <bundled cli.js> start`.
  If the user's LaunchAgent (`~/Library/LaunchAgents/sh.usejunior.junior.plist`)
  is installed, `cli.js start` loads it instead — the CLI already handles that.
- **Bundled runtime = an official Node binary**, not Electron-as-node. The
  server needs `node:sqlite` (Node ≥ 22.5) and the Agent SDK spawns `node` for
  Claude Code; node-pty is N-API so it works unchanged. Layout inside the app:

  ```
  Junior.app/Contents/Resources/
    node/bin/node                   official Node 22 LTS for the target arch
    junior/                         the usejunior package: dist/, package.json,
      dist/server/cli.js            production node_modules (npm ci --omit=dev)
      node_modules/…
  ```

  In dev (`npm start` in `desktop/`, unpackaged) the runtime falls back to the
  system `node` and the repo root (`../dist/server/cli.js`, after `npm run build`).
- **PATH comes from the login shell.** A Finder-launched app gets
  `/usr/bin:/bin:/usr/sbin:/sbin`; `claude`, `gh`, `git` would not resolve.
  The app reads `$SHELL -ilc 'printf %s "$PATH"'` once (5 s timeout, falls back
  to Homebrew + `~/.local/bin` defaults) and prepends the bundled `node/bin`.
- **Port** = `JUNIOR_APP_PORT` env, else `5178` (`DEFAULT_PORT` in
  `server/state.ts`). `JUNIOR_HOME` passes through unchanged. These exist so
  the app can be tested against an isolated daemon without touching prod.
- **URL** = `http://localhost:<port>/`. Loopback socket + loopback `Host`
  counts as "local" in `server/remote.ts`, so no pairing.
- **The notch is a second window, not a second app** (`../.docs/notch.md`). A
  transparent panel under the notch, always on top and click-through except
  where the strip is drawn (the main process hit-tests the pointer), that
  talks to the daemon over the web UI's own socket. It takes the keyboard only
  while a line is said or typed, and never makes Junior.app the front app.
  Speech to text is a small Swift helper (`native/voice.swift`) that runs on
  this Mac only and asks for the microphone under its own name.
- **Distribution**: Developer ID signed, hardened runtime, notarized. Each
  release carries a zip per arch (`install.sh` and the updater use it), a dmg
  per arch under a stable name (the browser download), and `latest-mac.yml`
  (the updater's feed). The app updates itself (`src/updater.ts`); builds
  without a Developer ID are ad-hoc signed and never update.

## Files

| file | owns |
|---|---|
| `src/daemon.ts` | find / start / restart the daemon, login-shell PATH, bundled runtime paths |
| `src/main.ts` | app lifecycle, single instance, windows (their own page shows only the splash), menu, tray, external links, window state (every window and its tabs) |
| `src/tabs.ts` | workspace tabs (`../.docs/workspaces.md`): a `WebContentsView` per open workspace at `/w/<id>/`, shown one at a time over its window; moving a tab between windows reparents its view; sleeping, needs-you counts, the `tabs:*` IPC |
| `src/tabs-model.ts` | the tab rules as data, pure (one tab per workspace, last tab closes the window, sleepers), tested in `../test/desktop-tabs.test.ts` |
| `src/browser.ts` | the browser pane's host (`../.docs/browser.md`): a tab per session in the profile the daemon names, parking window, CDP, sign-in popups, context menu, shortcuts and find, the `/browser-host` link to the daemon |
| `src/browser-jar.ts` | one partition per browser profile: Chrome user agent, permissions, downloads, sites with saved logins, clearing and dropping a jar (its folder goes at the next launch), flushing cookies on quit |
| `src/browser-popup.ts` | a tab's sign-in window ("Sign in with Google"): a real window around the opener's guest, with a read-only address strip and the host in the title |
| `src/browser-wire.ts` | a copy of the wire (`../core/browser/wire.ts`) and of `partitionOf` / `siteOf` (`../core/browser/profiles.ts`): desktop can't import outside `src/` |
| `src/notch.ts` | Junior in the notch (`../.docs/notch.md`): the panel window and where it sits, the ⌥J shortcut, prefs (`notch.json`), the tray rows, the `notch:*` IPC |
| `src/notch.html` | the strip itself: island, message feed, the line you say or type, the face; inline CSS and JS, no network |
| `src/notch-link.ts` | the notch's socket to a workspace's `/ws`: finds Junior's DM, sends a line, reads the working and needs-you counts. No Electron in it |
| `src/notch-fold.ts` | DM events into strip messages, pure, tested in `../test/desktop-notch.test.ts` |
| `src/notch-voice.ts` | runs `junior-voice` and parses its JSON lines; shortcut helpers |
| `native/voice.swift` | `junior-voice`: on-device speech to text, the notch's rectangle per display, mic and speech permission state |
| `scripts/build-native.mjs` | builds the universal `native/bin/junior-voice` with `swiftc` (skipped with a warning when there is none; `--require` fails instead) |
| `src/preload.cjs` | tiny preload (CommonJS): exposes `window.juniorDesktop` (window chrome, the browser pane's controls, workspace tabs) and, to `notch.html` only, `window.juniorNotch` |
| `src/splash.html` | the "starting junior…" / error page shown before the daemon answers |
| `scripts/build.mjs` | root build → stage server → fetch Node → electron-builder (Developer ID + notarize, or ad-hoc) → zip/dmg |
| `scripts/icon.mjs` | `build/icon.icns` from `web/public/icon-1024.png` |
| `electron-builder.yml` | packaging config |
| `../install.sh` | the `curl \| sh` installer |
| `../.github/workflows/desktop.yml` | CI build of the app on a release tag |

## `src/daemon.ts` contract (consumed by `main.ts`)

```ts
export type DaemonHealth = { app: 'junior'; version: string; pid: number; port: number; db: string; liveSessions: number }
export const PORT: number                                   // JUNIOR_APP_PORT ?? 5178
export function daemonUrl(): string                         // http://localhost:PORT/
export async function probe(): Promise<DaemonHealth | 'other' | null>   // null = nothing listening
export async function ensureDaemon(onStatus?: (msg: string) => void): Promise<DaemonHealth>
  // probe → if junior, return; if 'other', throw a readable Error; else start the
  // bundled daemon via `cli.js start` and poll health up to 20 s; throws with the
  // last 20 lines of the log on failure.
export async function restartDaemon(): Promise<DaemonHealth>   // `cli.js restart`, then poll
export function runtime(): { node: string; cli: string; bundled: boolean }
export async function loginShellEnv(): Promise<NodeJS.ProcessEnv>  // cached
export function logFile(): string                            // $JUNIOR_HOME/server.log or ~/.junior/server.log
```
