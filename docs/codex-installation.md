# Install Pretty MD

## New installation (one command · macOS, Linux, WSL)

Requires **Git**, **Codex desktop**, and **Codex CLI 0.175.0+** (`codex` on PATH). Optional automatic hooks require **Node.js 22+**.

```sh
curl -fsSL https://raw.githubusercontent.com/WILSONPLUR/pretty-md/main/install.sh | bash
```

Inspect-first option:

```sh
curl -fsSL https://raw.githubusercontent.com/WILSONPLUR/pretty-md/main/install.sh -o install.sh
less install.sh
bash install.sh
```

Direct CLI commands (PowerShell, Fish, or manual install):

```sh
codex plugin marketplace add WILSONPLUR/pretty-md --ref main
codex plugin add pretty-md@pretty-md-local
```

### Connect and verify in a fresh chat

1. Restart Codex.
2. Open **Plugins → Pretty MD Local → pretty-md → Apps** (or **Manage**) and complete **Connect** beside **pretty-md** so the row shows green **Connected**.
3. Optional: review and approve **Hooks** from the plugin gear menu (requires Node.js 22+).
4. Start a **fresh chat**, select **pretty-md**, and send:

```text
Render # Hello world in Pretty MD and return the reader link.
```

Open the returned **[Open in Pretty MD]** link. Inline Markdown or a **Connected** badge alone does not confirm the rendering tool works.

This is one package installation. Pretty MD references the existing registered ChatGPT Sites app through `.app.json`; Sites supplies the hosted tools and account connection. The skills and local hooks stay in the GitHub package.

## Already installed (update or migrate)

### Git marketplace install

Rerun the one-command installer above, or run:

```sh
codex plugin marketplace upgrade pretty-md-local
codex plugin add pretty-md@pretty-md-local
```

`install.sh` inspects `codex plugin marketplace list --json` and upgrades only the matching `WILSONPLUR/pretty-md` Git marketplace before refreshing `pretty-md@pretty-md-local`.

### Existing local clone

If you previously installed from a local clone, `install.sh` leaves your clone and marketplace configuration intact. Update inside your existing clone:

```sh
cd /path/to/pretty-md
git pull --ff-only
codex plugin add pretty-md@pretty-md-local
```

Or migrate to the managed Git marketplace:

```sh
codex plugin marketplace remove pretty-md-local
codex plugin marketplace add WILSONPLUR/pretty-md --ref main
codex plugin add pretty-md@pretty-md-local
```

Restart Codex and run the fresh-chat render check in a new chat. Codex loads an installed cache, so pulling alone is insufficient. Do not install another Pretty MD copy.

## Hosted connection unavailable

The registered Site app must be accessible to your account. A public website does not establish public availability of its registered integration. The owner's connection is distinct from public distribution; access and rendering with an unrelated account still need verification. If access is denied, report that error rather than repeatedly cloning or installing. The public release of the existing integration remains a publisher task.

Version 0.4.10 incorrectly configured the Site as a standalone raw MCP URL. Its login failed with `Dynamic client registration not supported`; CIMD was also rejected. Version 0.4.12 removes that raw connection. Do not run `codex mcp login pretty-md` for this package.

If a separate user-level MCP server named `pretty-md` was added during troubleshooting, inspect it with `codex mcp get pretty-md`. Remove that redundant raw configuration with `codex mcp remove pretty-md` only if it points to this Site and was added for the old setup. That command removes the standalone server configuration, not the installed plugin or its app binding.

## Browser and phone use

Open https://pretty-md.yourshows12.chatgpt.site/ and choose **Choose file** or **Paste Markdown**. This works without plugin installation and renders local files on your device. It does not create a hosted tool-generated link.

New tool-generated links open without login for anyone holding the link and expire after 24 hours. Readers can edit locally and download a copy; saving the hosted original requires its signed-in owner. Older account-only links still require the account that created them; render again for a no-login link. Local hooks need Node.js 22 or later on the execution host and hook trust. They do not provide native mobile installation.

See [data handling](data-handling.md) for the service policy.

## Manifest compatibility

Version 0.4.11 declared a registered app but the installed Codex 0.155.1 client reported no app dependencies for its root portable manifest. Version 0.4.12 uses only `.codex-plugin/plugin.json`, referencing the same `.app.json`. A native `plugin/read` check resolves the Pretty MD app in this layout. Do not add a root `plugin.json` alongside it on this client: it masks the working app declaration. Tool invocation still needs verification in a fresh host session.
