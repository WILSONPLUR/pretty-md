# Data handling

Pretty MD sends the Markdown you explicitly render to the publisher-operated hosted service at `pretty-md.yourshows12.chatgpt.site`. Documents are stored in R2 with opaque IDs and authenticated user ownership. Anyone holding a newly generated reader link can read the document, edit locally, and download a copy without login. Saving changes to the hosted document still requires its signed-in owner. Older documents without explicit link-access metadata retain account-only reads; render again to create a no-login link.

Reader links expire 24 hours after creation; opening or saving does not extend expiry. Revision snapshots created via **Copy revision prompt** inherit the original document's exact expiry and are owner-only via `pretty_md_get_revision`. Expired views and revision snapshots are deleted on access and swept in bounded cursor-based background batches, so physical deletion can happen later while the service is idle. Documents may also remain in normal conversation tool history. The service accepts up to 2 MB of UTF-8 Markdown per document. Reader preferences stay in browser local storage.

Trusted local hooks keep change-tracking signatures and temporary plan delivery state in the host-provided plugin data directory. Pending plan text is removed after confirmed delivery; receipts and pending state expire on a subsequent hook event after 24 hours. There is no background deletion task.

Unsaved drafts and uploaded image bytes stay in browser session storage for recovery. Saving or discarding clears the recovery record; downloading a copy keeps it until the draft is resolved or the browser session ends. Browsers may restore session storage when restoring tabs. A conflicting draft retains its original baseline across reloads, while permissions and the reviewed remote version are always read from the server.

Public hashed reader JavaScript is archived separately under `reader-assets/` in the same R2 bucket before a hosted page is issued. These assets contain application code, not document text or user identities, and do not use the document's 24-hour expiry. Old hashes are retained across deployments for immutable caching and open tabs; document and revision cleanup never scans this prefix.

See [installation](codex-installation.md) and [release verification](release.md) for setup and operational checks.

The publisher operates this shared service as an early release. Report service issues through the repository’s GitHub Issues page; do not post private content or credentials. The MIT license covers source code and does not promise hosted service availability.
