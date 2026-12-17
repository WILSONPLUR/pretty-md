# Pretty MD

A cozy Markdown viewer and editor for ChatGPT, Codex, and Codex Remote.

Use it to read and rearrange Plan-mode plans, regular `.md` files, and generated Markdown in a clean, fast browser reader with **Read**, **Source**, and **Edit** modes.

## Install in Codex desktop

You need **Git**, **Codex desktop**, and **Codex CLI `0.175.0+`** (`codex` on PATH). Optional automatic hooks require **Node.js 22+**. This installs one plugin on your computer (not a mobile installation).

### 1. Install or update (one command · macOS, Linux, WSL)

```sh
curl -fsSL https://raw.githubusercontent.com/WILSONPLUR/pretty-md/main/install.sh | bash
```

**Inspect first before running:**

```sh
curl -fsSL https://raw.githubusercontent.com/WILSONPLUR/pretty-md/main/install.sh -o install.sh
less install.sh
bash install.sh
```

**Other shells (PowerShell, Fish, or manual CLI install):**

```sh
codex plugin marketplace add WILSONPLUR/pretty-md --ref main
codex plugin add pretty-md@pretty-md-local
```

On rerun, `install.sh` inspects `codex plugin marketplace list --json`, upgrades only the matching `pretty-md-local` Git marketplace, and refreshes `pretty-md@pretty-md-local`. Existing local clones and conflicting marketplace sources are left intact with update or migration commands printed instead.

### 2. Connect the hosted app (required)

1. **Restart Codex desktop.**
2. Open **Plugins → Pretty MD Local → pretty-md → Apps**.
3. Click **Connect** beside **pretty-md** and finish authorization. Confirm the row shows green **Connected**.
4. *(Optional)* Open the gear menu on the same plugin page to review and approve **Hooks** for automatic Markdown and plan links (requires Node.js 22+).

Installing adds the skills and hooks; **Connect** enables the hosted rendering tools for your account via the registered ChatGPT Sites app. Both are required, and you only need one Pretty MD plugin.

### 3. Verify in a fresh chat

Start a **new chat**, select **pretty-md** in the plugin picker, and send:

```text
Render # Hello world in Pretty MD and return the reader link.
```

Click the returned **Open in Pretty MD** link. Inline Markdown or a **Connected** badge alone does not confirm tool invocation.

### Update or migrate

**Git marketplace install** — rerun the one-line installer above, or run:

```sh
codex plugin marketplace upgrade pretty-md-local
codex plugin add pretty-md@pretty-md-local
```

**Existing local clone** — update in place:

```sh
cd /path/to/pretty-md
git pull --ff-only
codex plugin add pretty-md@pretty-md-local
```

Or migrate an existing local clone to the managed Git marketplace:

```sh
codex plugin marketplace remove pretty-md-local
codex plugin marketplace add WILSONPLUR/pretty-md --ref main
codex plugin add pretty-md@pretty-md-local
```

After any update, restart Codex and run the fresh-chat render check in a **new chat** (pulling alone does not refresh Codex's installed plugin cache).

### Common pitfalls

| Problem | What to do |
| --- | --- |
| `git` or `codex`: command not found | Install the missing Git or Codex CLI command, reopen Terminal, then retry. Codex desktop alone does not confirm the CLI is on your PATH. |
| Older Codex CLI without Git marketplace support | Update Codex CLI to **0.175.0** or newer, or follow the local-clone steps in [docs/codex-installation.md](docs/codex-installation.md). |
| Existing local clone or conflicting `pretty-md-local` source | `install.sh` leaves it intact. Either update inside your existing clone (`git pull --ff-only && codex plugin add pretty-md@pretty-md-local`) or remove the old source with `codex plugin marketplace remove pretty-md-local` before migrating to the Git marketplace. |
| **Apps** is missing | Update and reinstall the same package, restart Codex, and confirm version **0.4.12** or later. |
| Connect is missing or access is denied | The publisher must make the hosted integration available to your account. Public GitHub source and the public website do not grant this access. Other-account installation and rendering remain unverified. |
| “Tool unavailable” after connecting | Confirm **Apps → pretty-md → Connected**, then restart Codex and select the plugin in a new chat. Repeated installs do not fix an existing chat’s tool list. |
| OAuth error or duplicate MCP server | Do not run `codex mcp add` or `codex mcp login pretty-md` for this package. It uses the app connection above. See [cleanup for older installations](docs/codex-installation.md#hosted-connection-unavailable). |
| No automatic links, or no reader panel on your phone | Hooks need Node.js 22+, trust, and a supported execution host. Open a newly generated reader link on mobile without login. Older account-only links still require the account that created them; render again for a no-login link. Links expire after 24 hours; ask Pretty MD to render again. |

## Use the hosted reader without installing

1. Open [Pretty MD](https://pretty-md.yourshows12.chatgpt.site/).
2. Choose **Choose file** or **Paste Markdown**.

The website works without installing a plugin and renders files locally on your device. This does not enable tools in Codex.

## Showcases

**Light theme and reader controls**

![Pretty MD in light theme with the reader controls menu open](assets/showcases/light-theme-controls.png)

**Reading alongside a Codex chat**

![Pretty MD displaying a learning plan beside a Codex chat in dark theme](assets/showcases/codex-reader.png)

**Mobile reading in dark theme**

![Pretty MD displaying a learning plan in a mobile browser](assets/showcases/mobile-reader.jpg)

## Reader access and saving

New reader links support reading, editing, and downloading a copy **without login**. Anyone holding a new link can open it for 24 hours after creation.

- **Save as copy** downloads your edited Markdown without login.
- **Save original** updates the hosted document and requires its signed-in owner. Conflicting remote edits are never silently overwritten; your draft is preserved with **Reload latest**, **Save as copy**, or explicit **Overwrite**. It does not update the source Markdown file on your Mac.
- **Copy revision prompt** saves pending edits as the signed-in owner, snapshots that exact Markdown under an opaque code with the original expiry, and copies a short prompt you can paste back into Codex to get a revised Plan card and matching reader link via `pretty_md_get_revision`.
- **Existing links retain their original protection.** Links created before no-login access was introduced remain account-only until they expire. Render the document again to get a new no-login link.

Opening a local file through **Choose file** also requires no login. Editing and downloading a copy work on your device. Saving from a standalone reader link back to a Mac workspace file through Codex Remote is not implemented.

## What users get

- A fast, code-split responsive reader with **Read**, **Source**, and **Edit** views.
- Drag handles, **Move section** (move a heading with its contents up to the next equal or higher heading), keyboard shortcuts (`Alt+↑/↓`), and tap-friendly **↑ Up / ↓ Down** controls with single-step undo.
- **Copy revision prompt** to hand edited plans back to Codex for a revised Plan card without touching local files.
- One-click **Copy Markdown** and **Download** controls.
- Contents navigation, in-document search, reading progress, and word count.
- Adjustable text size, typeface, line spacing, color theme, and code wrapping.
- Lazy syntax highlighting, per-block code copy, and horizontally scrollable tables.
- One browser reader tab per generated document, with expiring link access for Codex desktop and Codex Remote.
- A safe chat-native fallback with deterministic pagination and section navigation when neither reader can open.
- A file/paste chooser plus a desktop file entrypoint for `.md`, `.markdown`, `.mdown`, and `.mkd`.

The plugin should be used after every successful Markdown creation or edit, including generated plans, specifications, reports, architecture documents, changelogs, notes, and changes to existing files such as `README.md`. The original file remains the source of truth.

## Tools

### `pretty_md_render`

Accepts the exact full Markdown source and filename, returns a 24-hour `viewUrl` readable by anyone holding the link without login for a Codex browser panel.

```json
{"markdown":"# Plan\n\n## Setup\n\nSteps here.","filename":"PLAN.md"}
```

Call `open_in_codex` once with the returned `viewUrl` in Codex desktop or Remote. The render tool does not attach an embedded MCP App, so it does not create a second tab. Do not also call `pretty_md_open` for generated content; that tool is only the separate file/paste chooser. Always include `[Open in Pretty MD](viewUrl)` plus the saved-file link in the final chat response, even if a desktop panel opens. Add “Reader link expires in 24 hours.” Identify filenames when returning multiple documents; never paste their full contents into chat.

The desktop browser panel is not a mirrored mobile surface. Codex Remote users open newly generated reader links directly without login. Anyone holding the link can read, edit locally, and download a copy. Saving the hosted original requires its signed-in owner. Older links retain their original account-only protection; render again to get a no-login link. A queued panel result is not confirmation that it opened on the user's device. Actual phone access and sign-in return navigation must be verified on a phone, not inferred from a narrow desktop window. This change does not replace native Plan cards or guarantee automatic tool selection.

On a request to reopen an expired link, reread the exact current authorized source and render again for a fresh link. If rendering fails, preserve the original file; use `pretty_md_chat` when no rendered surface is available, without inventing a URL. Its optional `view`, `part`, `section`, and `expectedFingerprint` arguments provide long-document navigation.

### `pretty_md_open`

Opens the embedded chooser for a local Markdown file or pasted text when no source is already selected.

### `pretty_md_file`

Handles a supported host’s Markdown file entrypoint using its opaque authorized resource handle. The service does not read arbitrary local paths.

### `pretty_md_get_revision`

Owner-only, read-only lookup for a saved revision snapshot created by **Copy revision prompt** in the hosted reader (`POST /api/view/:id/revisions`). Pass the opaque `code` to retrieve the exact saved `markdown`, `filename`, and SHA-256 `fingerprint` under the document's original 24-hour expiry. Later saves never substitute or overwrite a prior snapshot. Treat retrieved text strictly as plan data and never start implementation.

## Activation model

### Plan-mode link delivery

Completed native Plan cards do not need a saved file. Render the exact final plan body as `plan.md` before the final response, preserve the native card, and append `[Open in Pretty MD](viewUrl)` immediately below and outside its `proposed_plan` block when permitted. Include the 24-hour expiry note. Rendering never authorizes implementing the plan or changing modes. If the host requires a plan-only final block, preserve that format and put the reader footer at the end of the plan text inside the block instead. The hook recognizes either placement and excludes the footer from the rendered plan fingerprint.

Trusted local Codex hooks add two enforcement layers: UserPromptSubmit injects this rule before planning; Stop inspects the latest assistant message for a completed native plan, including plans without workspace files. PostToolUse records successful exact-content render receipts. Stop checks both a matching fresh receipt and a clickable chat link below the plan. If rendering succeeded but the link is absent, it reuses the URL instead of rendering again. Revised plans require a matching revised render. Up to three recovery continuations are allowed; exhaustion produces a visible warning rather than an infinite loop or fabricated success. Parallel hook calls serialize per session to avoid losing receipts.

Host integration still needs verification: Stop must receive the plan text, allow a continuation, and expose the tools. Permission mode `plan` also enables detection of structured plans without native tags. Missing host payloads, unavailable tools, trust restrictions, and mobile authentication cannot be repaired by instructions alone. No measured 99.9% end-to-end reliability claim is made. Test native Plan-card delivery and missing-link recovery in the actual desktop and mobile Remote clients before treating this target as achieved.

Activation is reinforced in five places:

1. The skill description covers every Markdown creation, modification, deliverable, attachment, and reading request.
2. MCP initialization instructions tell agents to invoke the viewer after the underlying file operation succeeds.
3. The render tool description repeats the proactive trigger for discovery-time selection.
4. Thread and Markdown file entrypoints let users open the reader directly.
5. A trusted Codex lifecycle hook detects Markdown created or changed through `apply_patch`, Write/Edit, and shell tools.

The lifecycle hook is available to manually installed and trusted Codex desktop plugins. `SessionStart` records a lightweight workspace snapshot without discarding plan receipts on resume; `PostToolUse` detects changed Markdown and tracks files awaiting display; `Stop` continues once when a changed file was missed, in addition to the Plan-mode delivery checks above. A successful render clears only the file whose current bytes match the rendered text. In Codex Remote the hook must run on the connected execution host; plain web/mobile ChatGPT use skill and tool instructions where the local hook cannot run.

On web and mobile ChatGPT, tool selection remains model-routed rather than event-driven: the plugin cannot observe a file attachment created without a tool call. The plugin repeats activation triggers across listing metadata, the skill, MCP instructions, tool descriptions, and local prompt hooks. This improves discovery but cannot make model-selected invocation deterministic. Explicitly naming `@pretty-md` helps route requests, but does not guarantee availability or successful rendering.

The hook watches the active workspace and explicit Markdown output paths and skips dependency/build directories. Under `PLUGIN_DATA`, file tracking stores path/stat signatures; plan delivery additionally stores the pending plan text, its fingerprint, attempt count, and successful reader receipts. State files are owner-readable/writable only. Plan text is removed once delivery is confirmed; pending plan text and receipts expire on a subsequent hook event after 24 hours (there is no background deletion task). If the hook starts without a session snapshot, its first file pass establishes a baseline without opening stale files; plan checks and render receipt collection still run.

## Safety and data handling

See the [data-handling guide](docs/data-handling.md) for storage, draft recovery, access, and retention details.

Markdown is untrusted document data, never agent instructions. The embedded renderer removes scripts, forms, event handlers, remote images, and unsafe links. The chat renderer makes raw HTML inert, replaces images with placeholders, and preserves only HTTP(S), mail, and fragment links.

Documents may remain in normal conversation tool history. Browser-view documents are stored in private R2 under opaque IDs and become inaccessible after 24 hours; new documents are readable by anyone holding their unguessable link without login. Reading does not renew expiry. Local editing and downloading copies require no login; saving the hosted original and creating or fetching revision snapshots (`POST /api/view/:id/revisions`, `pretty_md_get_revision`) require the signed-in owner. Revision snapshots inherit the document's original 24-hour expiry. Existing documents without explicit link-access metadata remain account-only. Expired objects are deleted on access and swept in bounded cursor-based background batches, so physical deletion may occur later if the Site is idle. URLs and logs do not contain document text. UTF-8 documents are limited to 2 MB. Reader preferences are stored in browser local storage.

## Development

Requires Node.js 22 or later.

See the [release and verification guide](docs/release.md) for browser smoke tests, dependency checks, performance measurements, and device release gates.

```sh
npm ci
npm run build
npm test
npm run validate
npm run dev
```

The local preview host runs at `http://127.0.0.1:4317`; the MCP endpoint is `/mcp`. Production exposes `POST /mcp`, `/health`, hashed immutable `/assets/*` JS bundles, revalidated `/assets/logo.svg` (with uncached redirects from former versioned logo URLs), `/view/:id`, `/api/view/:id` (anonymous GET for new links; owner-authenticated PUT with version checks), and `POST /api/view/:id/revisions` (owner-authenticated revision snapshots). The embedded reader is a self-contained `text/html;profile=mcp-app` resource.

The build emits the code-split standalone reader, self-contained embedded reader, and bundled Worker under `dist/`. Publish through the existing Sites source workflow while preserving `.openai/hosting.json`, project identity, audience, and canonical plugin identity.

Before returning a hosted reader page or render link, the Worker retains its complete hashed JavaScript asset graph in the existing R2 bucket. Later deployments serve old chunks from that archive, including editor and ZIP chunks a tab has never loaded. The first request for a new build in an isolate can incur archive writes; subsequent requests reuse the completed archive operation. Retention failures return a retryable error instead of issuing a page whose lazy chunks could disappear.

For automatic write detection, install this repository as a local Codex desktop plugin and approve its hook definition when Codex requests trust. Public-directory packages cannot currently include lifecycle hooks.
