# G9Agent Desktop

Electron shell for the shared Web UI and local Gateway. It owns native windows, menus, notifications, runtime supervision and updates; agent execution stays in [the core](../../src/README.md).

## Development

Use the Node.js and pnpm versions declared at the repository root. From that root:

```sh
pnpm install --frozen-lockfile
pnpm --filter g9agent-desktop dev
pnpm --filter g9agent-desktop compile
pnpm --filter g9agent-desktop test
```

Development and packaging prepare an architecture-matched runtime and pinned native resources. This fork packages an unsigned Windows x64 installer and Linux x64/arm64 DEBs on matching native hosts. The manual Desktop Release workflow publishes to GitHub; PR packaging uploads artifacts without publishing. Updates use only this repository's GitHub Releases. See [release instructions](../../docs/release.md) and [upstream synchronization](../../docs/upstream-sync.zh.md).

Desktop includes Python 3.12, uv/uvx and a curated set of agent, data, statistics, plotting and document libraries on all three release targets. Settings > Advanced > Python environment enables it by default. The Gateway creates an offline, writable virtual environment under `G9AGENT_HOME/runtimes/python`, sharing the immutable bundled base libraries. Preference changes apply to subsequent turns and retain running tasks and MCP connections. See [bundled Python release inputs](../../docs/release.md#bundled-python).

Settings > Advanced shows Git beside Python, including the executing host's source, version and path. Windows desktop already bundles Portable Git/Git Bash and puts it on the runtime PATH; other hosts use their configured/system Git. Opening settings reads Python installation metadata without preparing an environment. Status requests time out after 20 seconds and explicit check requests after 90 seconds. While Python verification is in progress, Settings follows it with read-only requests every two seconds for up to seven minutes. Closing Settings cancels these requests without interrupting the shared Gateway check.

Windows allows up to three minutes for the first full Python import probe. Other commands have a one-minute budget. Only a timed-out import is retried once, with a one-minute budget in the same environment. Runtime logs report stage timings and failure categories without recording the command or raw output.

## Entry points and boundaries

- [main.ts](src/main.ts): application lifecycle, IPC and supervised Web/Gateway processes.
- [preload.ts](src/preload.ts): the constrained renderer bridge.
- [applicationMenu.ts](src/applicationMenu.ts): native commands and shortcuts.
- [updates.ts](src/updates.ts), [JsonReleaseProvider.ts](src/JsonReleaseProvider.ts) and [updateDownload.ts](src/updateDownload.ts): pinned release identity, differential/full download recovery and transport control; see [release policy](../../docs/release.md#differential-downloads-and-recovery).
- [build-runtime.mjs](scripts/build-runtime.mjs): runtime assembly; [installer documentation](resources/installer/README.md) explains transactional Windows payload replacement.
- [rebuild-brand-assets.mjs](../../scripts/rebuild-brand-assets.mjs) regenerates platform icons and README banners from the blue ring and Chinese lettering.
- [computerUse.ts](src/computerUse.ts): built-in native Driver lifecycle. Settings > External integrations > Computer Use controls it; macOS permissions belong to G9Agent Computer Use, not the main app. See [MCP](../../src/mcp/README.md).

Closing the window keeps background work running when a supported tray is available. Explicit Quit stops owned processes; updater failure must restore a working runtime. Do not terminate unrelated user processes.

Runtime readiness owns its probe sockets, retry timers and process listeners. Success, process failure, cancellation and the startup deadline release them before a replacement attempt begins; failed starts do not leave background polling behind.
Quit, update installation and runtime replacement cancel pending readiness before awaiting startup settlement. Each runtime coalesces launch and cleanup, prevents late startup stages from launching processes after shutdown, and retains failed cleanup for an explicit retry.

Caption menus retain each native popup through deferred close completion. `close()` stops hover tracking and returns a promise that resolves after native teardown. Renderer acknowledgements and queued menu switches resume after the native close callback exits; repeated close requests do not cancel that settlement. Native acceptance controls popup closure through renderer IPC and reads main-process debugger state after dismissal.

Notifications follow application preferences and OS policy. Windows uses native Toasts without numeric app badges. Supported app badges count background tasks and clear when the main window gains focus; conversation unread state is independent.

General uses a registered G9AgentGeneral workspace (Documents on Windows, home on macOS/Linux). Configuration may select another location; selection and migration must preserve existing files, validate directory identity and reject overlap with installation or state directories. See [configuration and paths](../../src/pilot/README.md).

Runtime logs are managed under userData/logs, or G9AGENT_HOME/logs for standalone services. The retention setting defaults to seven days. Download runtime logs exports redacted diagnostics; invalid configuration remains available for repair.

## Preference persistence

Ordinary application updates replace the installation payload and retain the user profile. Desktop theme mode, color palette, custom colors, wallpaper parameters and interface performance preferences live in Electron's `userData/appearance.json`; managed background images live in `userData/appearance-images/`. Language/theme updates merge into the saved appearance rather than replacing it. Model, tool and skill preferences live under `G9AGENT_HOME` (normally `~/.g9agent`); device UI choices also use the Web view's local storage. These locations must stay outside the installation directory. Desktop startup selects an available localhost port beginning at 3001; if it changes, local-storage-only choices such as project sorting and code editor options use a different origin and can appear reset. File-backed appearance, images and Gateway preferences are independent of that port.

Browser deployments keep appearance settings in local storage and images in IndexedDB, scoped to the browser profile and site origin (scheme, hostname and port). Reinstalling with personal-data deletion, clearing site data, changing the application profile/identity or changing the Web origin is outside normal update retention. Storage keys remain stable across palette refinements; the retired lavender preset remains readable as a custom choice without overwriting separately saved custom colors; user custom colors and image effects are preserved.

## Appearance tokens

The six presets use paired 12-step sRGB scales exported from the [Radix custom palette tool](https://www.radix-ui.com/colors/custom); source inputs are recorded in [themeScales.ts](src/themeScales.ts). [appearancePalette.ts](src/appearancePalette.ts) maps backgrounds to steps 1–2, interactions to 3–5, borders to 6–8, solid actions to 9–10 and text to 11–12. Contrast checks protect button labels and selected text; custom accents use the same semantic roles with derived colors. The UI, native caption and memory dashboard share these tokens. The original default light styling remains opt-out; all six palettes support dark and system mode. Wallpaper effects remain light-only, with saved images and adjustments retained across mode changes.

Use palette tokens for interactive accents (links, selection, focus, switches, progress and primary actions), including portalled menus and dark styles. Use `--pd-accent-strong` for colored text, `--pd-accent` / `--pd-button-hover` for solid buttons with white labels, and distinct soft/hover/selected tokens for their backgrounds. Permission bypass uses a separate amber warning pair. Success, errors, Git additions/deletions, file types, chart categories, product logos, document content and terminal/syntax colors retain their meanings across accents; their foreground/background pairs must still be readable in each mode. Editor chrome follows the palette while syntax categories remain distinct.

## Browser installation

Browser installation defaults to first use. Set `G9AGENT_DESKTOP_PLAYWRIGHT_INSTALL_MODE=preinstall` when packaging to install ahead of time. Linux mirror and offline installs require `unzip`. The archive fixture tests also use `zip` on Linux.

On Linux ARM64, the bundled Playwright uses revisioned builds. Its CLI lacks a download entry for Ubuntu 26.04 ARM64. On that release, the installer selects the compatible Ubuntu 24.04 ARM64 build unless you set `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE`. The public npmmirror preset retries a missing archive (HTTP 404) on the Playwright CDN. Explicit Chrome and FFmpeg base URLs use the corresponding `builds/chromium/<revision>/` and `builds/ffmpeg/<revision>/` paths without this fallback. For offline installs, put `chromium-linux-arm64.zip` in `G9AGENT_DESKTOP_PLAYWRIGHT_ARCHIVE_DIR`. The full set also needs `chromium-headless-shell-linux-arm64.zip` and `ffmpeg-linux-arm64.zip`.

## Validation

On macOS, the preload caption covers the sidebar's full top edge (or the native-controls width when collapsed). The workspace toolbar owns the remaining drag region; only session-title text and interactive controls opt out so double-click renaming and toolbar actions remain usable. Browser geometry coverage runs in `ui/e2e/desktop-drag-regions.spec.mjs`; native hit testing still requires the desktop chrome acceptance below on macOS.

The Node helper suite is collected by the test command above. [Desktop chrome acceptance](../../ui/e2e/desktop-chrome.smoke.mjs), [lifecycle acceptance](scripts/verify-desktop-lifecycle.cjs) and native installer checks need their stated build/platform prerequisites and isolated profiles. [Release verification](../../docs/release.md) checks the packaged payload; this fork disables executable signing and update signature enforcement while retaining checksum validation.

Caption-menu changes also require `pnpm --dir ui exec vitest run --project server server/services/windowsCaptionMenu.test.ts`; these fake-clock integration cases complement the desktop helper's real event-loop tests.

Shared development rules: [CONTRIBUTING.md](../../CONTRIBUTING.md). Test selection: [testing guide](../../docs/testing.md).
