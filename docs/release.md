# GitHub release

The owner creates an empty public GitHub repository and supplies its HTTPS URL. Run `npm ci`, `npm run build`, `npm test`, `npm audit`, `npm run test:browser`, and `npm run validate` before export. See [installation](codex-installation.md), [data handling](data-handling.md), and the [README](../README.md).

Run `npm run release:export -- --repository https://github.com/OWNER/REPO`. This creates `output/github-release` from an explicit file list (including `install.sh`), adds repository metadata, and excludes local Sites binding, Git history, credentials, and personal example documents. It never overwrites an existing export. Inspect the resulting tree before initializing Git there and pushing to the empty repository. Tag the exact version in `.codex-plugin/plugin.json` and `package.json`. Do not push this workspace’s existing history to the public repository.

Release the compatible Worker before updating the GitHub plugin package. The Worker archives the complete hashed JavaScript graph to the existing R2 bucket before returning a render link or reader page, and serves missing old hashes from that archive. Retain the `reader-assets/` prefix across deployments and rollbacks; do not include it in document-expiry cleanup. The hosted reader serves the canonical logo at `/assets/logo.svg` with revalidation caching (`public, max-age=0, must-revalidate` and `ETag`) and redirects former `/assets/logo-v1.svg`, `/assets/logo-v2.svg`, and `/assets/logo-v3.svg` routes to `/assets/logo.svg` with `Cache-Control: no-store`. Regenerate derived PNGs (`assets/logo.png` at 512 px and `assets/logo-icon.png` at 64 px) from `assets/logo.svg` with `npm run assets:logo`. Exercise the new build once before announcing it so archive errors are caught. Archive writes are part of cold link creation/page delivery and must be included in performance measurements.

The public export builds without a Sites project binding. To self-host, copy `.openai/hosting.example.json` to `.openai/hosting.json` and fill in your own Sites project ID. The publisher retains its original project binding and deployment workflow in the development checkout.

## Automated browser checks

Install the optional, pinned browser QA CLI with `npm install -g @playwright/cli@0.1.22` and have Chrome available. Run `npm run build` then `npm run test:browser`; set `PLAYWRIGHT_CLI` to use another installed executable path. This uses an isolated temporary browser profile and an ephemeral localhost preview, and closes both afterward. Artifacts go under `.context/tmp/`.

The smoke test loads the shipped hashed ESM bundles with the actual Worker CSP, checks deferred editor/highlighter loading, hostile Markdown, Read/Source/contents after a move, conflicts across repeated reloads, explicit overwrite, Markdown download, and editor/ZIP load failures. Unit tests additionally cover unclosed fences, adjacent lists, byte-preserving undo/redo, and old lazy chunks after a simulated deployment.

## Dependency verification

As of 2026-12-17, `npm audit` reports zero known vulnerabilities. DOMPurify is pinned to 3.5.1. Compatible transitive security updates are locked for process spawning, HTTP parsing, WebSockets, and URI handling. The scoped overrides use Zod 4.6.6 for the existing MCP extensions API and `@hono/node-server` 2.1.13 for the MCP SDK; this avoids an unrelated breaking migration to MCP extensions 0.3. Remove an override only after the upstream resolution selects a patched compatible version and both embedded metadata-contract and browser checks pass. Re-audit before every release; this result is not a guarantee against unknown vulnerabilities.

## Performance and device release gates

- Keep initial JavaScript, including static shared chunks, below 45 KiB gzip, with one initial document read and one initial render.
- On the same desktop, run 20 cold and 20 warm opens for both 6 KiB and 100 KiB documents, plus a 2 MiB stress case. Record median and p95 separately for link creation, open-to-readable-text, and Edit readiness.
- Compare against the unmodified 0.4.13 baseline. Target at least 30% lower median cold open time without a p95 regression. Compare native and hosted readers from equivalent user actions; report end-to-end delivery separately. Automated bundle/jsdom checks do not establish native speed.
- Verify a second account, a real Remote phone, anonymous reading, owner-only saves/revisions, and the Plugins list/detail/composer at 16, 24, 32, and 64 px in light and dark themes. A narrow desktop viewport is not real-device verification.
- Record results before claiming those gates passed. Native timing, production cross-account authorization, real-phone interaction, and actual Plugins surfaces remain manual release gates until evidence is collected.

Before announcing general availability, test fresh install (`install.sh`), rerun update, legacy local-clone preservation, missing prerequisites, and a second account: install, complete **Connect**, run the fresh-chat render check (`Render # Hello world in Pretty MD and return the reader link.`), and open the returned reader link on desktop and a real phone. Check trusted local hooks, Remote use, anonymous reading, local editing and copy downloads, owner-only hosted saves, conflict handling, revision snapshots (`pretty_md_get_revision`), legacy account-only reads, and expiry. Verify the Site remains public, new reader links work without login, and MCP creation plus hosted saves remain authenticated. Never expose shared service credentials in reader links.

Native mobile ChatGPT installation is deferred to a later public-directory submission with a package that excludes lifecycle hooks.

## Registered Sites connection

The GitHub/local marketplace package includes `.app.json` and uses the existing Sites app binding. Do not replace it with a raw `/mcp` OAuth entry. Verify access with a second account before announcing general public availability.

GitHub distribution is separate from directory submission. Do not upload this source package unchanged to the public directory: its app binding and lifecycle hooks require a separate supported submission flow that preserves the canonical Site integration. Public review and publisher setup remain incomplete.
