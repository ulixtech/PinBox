# Pinbox — Smart Bookmark Organizer (browser extension)

Visit lots of sites, bookmark the useful ones, forget where they went? Pinbox
files every bookmark for you: **title + URL (+ page description when available) →
AI category + tags + one-line summary**, then shows everything **folder-wise**
so you see the complete library when you need it.

## Install (Chrome / Edge / Brave / Arc, ~1 minute)

1. Download/unzip this folder (`bookmark-ai-extension.zip`).
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** → select the `bookmark-ai-extension` folder.
5. Pin the Pinbox icon in the toolbar.

Firefox: `about:debugging` → *This Firefox* → *Load Temporary Add-on* → pick `manifest.json`. (MV3 service-worker differs slightly; Chrome-family is the primary target.)

## Setup — pick a provider

1. Get a key at https://openrouter.ai/keys (free tier works) or https://platform.openai.com/api-keys.
2. Right-click the Pinbox icon → **Options** (or Settings inside the organizer).
3. Choose the provider, paste the key, hit **Fetch models from API**, pick a model, then **Save**. In Settings → Behavior, explicitly enable AI sharing if you want provider classification. Use **Test key & model** only when you choose to send a test request.

- Default provider is OpenRouter with `openrouter/free`, which auto-picks a free model at zero cost.
- For speed/quality use `google/gemini-2.5-flash` or `openai/gpt-4o-mini`, a fraction of a cent per bookmark.
- No key? It still works offline with built-in rules (domains/keywords → folders).

Your key is stored in `chrome.storage.local` on this device and is not bundled or synced by Pinbox. Bookmark details are not sent to an AI provider unless you enable the explicit **Allow sending...** setting. You can exclude exact domains or subdomains in Settings. When sharing is off or a domain is excluded, Pinbox uses local rules. Provider policies and retention are controlled by that provider, not Pinbox.

## Use

| Action | How |
|---|---|
| Save the page you are on | Click the pin tab on the right edge of any site, or press **Alt+S**, or toolbar icon → **Mark** |
| Save + categorize current page | Toolbar icon → **Mark**, or right-click page → *Bookmark with Pinbox* |
| Auto file normal bookmarks | Built in: any bookmark you create in Chrome is classified automatically (toggle in Settings) |
| Find something later | Toolbar icon → **Open organiser**, or search inside it |
| Organize old bookmarks | Organizer sidebar → **Import & classify bookmarks** |
| Move a bookmark to another folder | Dropdown on any card in the organizer |
| Pin a folder to the top | Hover a folder in the sidebar → pin icon |
| Re-run AI on a folder/search | **Re-classify visible with AI** in the organizer |
| Make AI categories real browser folders | **Sync to browser folders** (creates folders under Bookmarks Bar and moves bookmarks there) |
| Find dead links | **Check dead links** in the sidebar, then review and remove |
| Change the accent color | Settings → **Theme** (Orange, Blue, Teal, Graphite) |
| Backup | **Export library (JSON)** in the organizer |

## How classification works

1. Saving/classifying a bookmark does not probe its URL. Only when you explicitly run **Check dead links** does Pinbox send reachability requests to the saved destinations. Only explicit 404/410 responses count as dead; network/CORS/timeouts are uncertain.
2. If AI sharing is enabled, a key is configured, and the bookmark domain is not excluded, Pinbox sends a chat request for `category`, `tags`, and `summary`. Strict `json_schema` is requested first, with `json_object` and plain-completion fallbacks for models that do not support it.
3. If AI sharing is off, the domain is excluded, no key is configured, or an AI call fails, local rules match known domains (Figma → *UI / Design*, GitHub → *Development*, YouTube → *Video & Media*, …).
4. Category names are canonicalized, so `Ui/Design` and `UI / Design` collapse into one folder instead of creating duplicates.
5. Result is stored locally with the bookmark; the organizer groups by category as folders.

## Files

- `manifest.json` — MV3 manifest (bookmarks, storage, context menus, scripting)
- `background.js` — auto-classify on bookmark creation, Alt+S, context menu, bulk import, widget injection
- `lib/lib.js` — shared: settings/storage, provider clients, offline rules, themes, toasts, sounds
- `widget.js` — floating pin tab injected on every http/https page
- `popup.html/js` — toolbar popup: Mark, Open organiser
- `dashboard.html/js` — full organizer: folder-wise view, search/sort, move, re-classify, sync, dead links, debugger
- `options.html/js` — provider, key, model, theme, categories
- `theme.css` — design tokens, accent themes, toast styles
- `fonts/` — bundled Inter woff2 files

## Privacy / safety

- API keys are stored locally in `chrome.storage.local`; do not export or share your browser profile as if it contained no secrets.
- Sending bookmark title, URL, and optional page description to an AI provider requires explicit opt-in. Opt-in defaults off. Domain exclusions match the specified domain and its subdomains.
- Model-list fetching and the explicit API-key test contact the selected provider when you click those controls; the key and test prompt are sent for those actions.
- The explicit **Check dead links** action contacts the saved destination sites to check reachability. Saving and classifying alone does not probe bookmark URLs.
- Only `http/https` pages are accepted; `chrome://`, `about:` etc. are ignored.
- All titles/URLs are rendered as text (no HTML injection); sync-to-folders only runs when you click it.
- Removing an entry in the organizer does not delete your actual browser bookmark.

## Development and release status

Pinbox is a plain JavaScript Manifest V3 extension with no package manager or third-party runtime dependencies. Run `node --test tests/*.test.js` for the built-in tests, and `node --check` on JavaScript files for syntax checks. Load unpacked in a Chromium browser and manually test save, classify, import, export, settings, link checks, and browser-folder sync before release.

MIT licensing is included in `LICENSE`; confirm the copyright holder is accurate and authorized before publishing. Verify ownership/redistribution rights for bundled fonts and icons, test supported browsers, and review requested permissions and provider privacy terms. See `CONTRIBUTING.md`, `SECURITY.md`, and `RELEASE_CHECKLIST.md`.

## Cost note

Provider model prices and free-tier limits change. Review the selected provider's current pricing before enabling AI sharing; Pinbox cannot guarantee a particular request cost.
