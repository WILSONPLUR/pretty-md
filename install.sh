#!/usr/bin/env bash
set -euo pipefail

REPO_SLUG="WILSONPLUR/pretty-md"
REPO_URL="https://github.com/${REPO_SLUG}"
REF="${PRETTY_MD_REF:-main}"
MARKETPLACE_NAME="pretty-md-local"
PLUGIN_NAME="pretty-md"
PLUGIN_SELECTOR="${PLUGIN_NAME}@${MARKETPLACE_NAME}"

info() {
  printf '%s\n' "$*"
}

warn() {
  printf 'Warning: %s\n' "$*" >&2
}

die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

require_command() {
  local cmd="$1"
  local help="$2"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    die "'$cmd' was not found on PATH. ${help}"
  fi
}

check_codex_capabilities() {
  local list_help add_help upgrade_help plugin_add_help
  list_help="$(codex plugin marketplace list --help 2>&1 || true)"
  add_help="$(codex plugin marketplace add --help 2>&1 || true)"
  upgrade_help="$(codex plugin marketplace upgrade --help 2>&1 || true)"
  plugin_add_help="$(codex plugin add --help 2>&1 || true)"

  if [[ "$list_help" != *"--json"* ]] || [[ "$add_help" != *"--ref"* ]] || [[ "$upgrade_help" != *"MARKETPLACE_NAME"* ]] || [[ "$plugin_add_help" != *"PLUGIN"* ]]; then
    warn "Your Codex CLI does not expose Git marketplace commands (requires Codex CLI 0.175.0 or newer)."
    info ""
    info "Update Codex CLI, then rerun this installer, or install from a local clone:"
    info "  git clone ${REPO_URL}.git"
    info "  cd pretty-md"
    info "  codex plugin marketplace add ."
    info "  codex plugin add ${PLUGIN_SELECTOR}"
    exit 1
  fi
}

check_node_for_hooks() {
  if ! command -v node >/dev/null 2>&1; then
    info "Note: Node.js 22+ was not found. The plugin and hosted reader work without it; install Node.js 22+ if you want optional automatic local hooks."
    return
  fi
  local version major
  version="$(node -v 2>/dev/null || true)"
  major="${version#v}"
  major="${major%%.*}"
  if [[ -n "$major" && "$major" =~ ^[0-9]+$ && "$major" -ge 22 ]]; then
    info "Node.js ${version} detected (compatible with optional local hooks)."
  else
    info "Note: Node.js ${version:-unknown} detected. Optional automatic local hooks require Node.js 22+; the hosted reader works without hooks."
  fi
}

inspect_marketplace() {
  local json="$1"
  if command -v node >/dev/null 2>&1; then
    node -e '
const fs = require("node:fs");
const targetName = process.argv[1];
const repoSlug = process.argv[2].toLowerCase();
const expectedRef = process.argv[3];
const raw = fs.readFileSync(0, "utf8");
let data;
try {
  data = JSON.parse(raw);
} catch {
  console.log("PARSE_ERROR");
  process.exit(0);
}
const list = Array.isArray(data) ? data : (Array.isArray(data?.marketplaces) ? data.marketplaces : []);
function normSource(src) {
  if (typeof src !== "string") return "";
  return src.trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/^git@github\.com:/i, "")
    .replace(/^ssh:\/\/git@github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}
const entry = list.find((item) => item && item.name === targetName);
if (!entry) {
  console.log("MISSING");
  process.exit(0);
}
const srcObj = entry.marketplaceSource || {};
const sourceType = String(srcObj.sourceType || srcObj.type || (entry.root ? "local" : "unknown")).toLowerCase();
const sourceVal = String(srcObj.source || srcObj.url || srcObj.repo || entry.root || "");
const refVal = String(srcObj.ref || srcObj.branch || "");
const rootVal = String(entry.root || sourceVal || "");
if (sourceType === "local") {
  console.log(["LOCAL", rootVal, sourceVal].join("\t"));
  process.exit(0);
}
if (sourceType === "git" && normSource(sourceVal) === repoSlug && (!refVal || refVal === expectedRef)) {
  console.log(["GIT_MATCH", sourceVal, refVal].join("\t"));
  process.exit(0);
}
console.log(["CONFLICT", sourceType, sourceVal, refVal].join("\t"));
' "$MARKETPLACE_NAME" "$REPO_SLUG" "$REF" <<<"$json"
    return
  fi

  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, re, sys
target_name, repo_slug, expected_ref = sys.argv[1], sys.argv[2].lower(), sys.argv[3]
try:
    data = json.load(sys.stdin)
except Exception:
    print("PARSE_ERROR")
    sys.exit(0)
items = data if isinstance(data, list) else (data.get("marketplaces", []) if isinstance(data, dict) else [])
def norm(src):
    if not isinstance(src, str):
        return ""
    s = src.strip()
    s = re.sub(r"^https?://github\.com/", "", s, flags=re.I)
    s = re.sub(r"^git@github\.com:", "", s, flags=re.I)
    s = re.sub(r"^ssh://git@github\.com/", "", s, flags=re.I)
    s = re.sub(r"\.git$", "", s, flags=re.I)
    return s.rstrip("/").lower()
entry = next((item for item in items if isinstance(item, dict) and item.get("name") == target_name), None)
if not entry:
    print("MISSING")
    sys.exit(0)
src_obj = entry.get("marketplaceSource") or {}
source_type = str(src_obj.get("sourceType") or src_obj.get("type") or ("local" if entry.get("root") else "unknown")).lower()
source_val = str(src_obj.get("source") or src_obj.get("url") or src_obj.get("repo") or entry.get("root") or "")
ref_val = str(src_obj.get("ref") or src_obj.get("branch") or "")
root_val = str(entry.get("root") or source_val or "")
if source_type == "local":
    print("\t".join(["LOCAL", root_val, source_val]))
elif source_type == "git" and norm(source_val) == repo_slug and (not ref_val or ref_val == expected_ref):
    print("\t".join(["GIT_MATCH", source_val, ref_val]))
else:
    print("\t".join(["CONFLICT", source_type, source_val, ref_val]))
' "$MARKETPLACE_NAME" "$REPO_SLUG" "$REF" <<<"$json"
    return
  fi

  # Minimal fallback if neither node nor python3 is installed.
  if [[ "$json" != *"\"${MARKETPLACE_NAME}\""* ]]; then
    printf 'MISSING\n'
  else
    printf 'NO_JSON_PARSER\n'
  fi
}

print_next_steps() {
  info ""
  info "Next steps:"
  info "  1. Restart Codex desktop."
  info "  2. Open Plugins -> Pretty MD Local -> pretty-md -> Apps, then click Connect beside pretty-md (confirm green Connected)."
  info "  3. Optional: open the gear menu on the same plugin page to review and approve Hooks (requires Node.js 22+)."
  info "  4. Start a fresh chat, select pretty-md, and test:"
  info "       Render # Hello world in Pretty MD and return the reader link."
  info "     Open the returned [Open in Pretty MD] link to confirm rendering works."
}

main() {
  require_command git "Install Git, reopen Terminal, and retry."
  require_command codex "Install the Codex CLI (0.175.0+), reopen Terminal, and retry."
  check_codex_capabilities

  local list_json
  if ! list_json="$(codex plugin marketplace list --json)"; then
    die "Unable to inspect configured Codex marketplaces via 'codex plugin marketplace list --json'."
  fi

  local inspection status field1 field2 field3
  inspection="$(inspect_marketplace "$list_json")"
  IFS=$'\t' read -r status field1 field2 field3 <<<"$inspection"

  case "$status" in
    MISSING)
      info "Adding Pretty MD Git marketplace (${REPO_SLUG} @ ${REF})..."
      codex plugin marketplace add "${REPO_SLUG}" --ref "${REF}"
      info "Installing ${PLUGIN_SELECTOR}..."
      codex plugin add "${PLUGIN_SELECTOR}"
      info "Pretty MD installed."
      check_node_for_hooks
      print_next_steps
      ;;
    GIT_MATCH)
      info "Updating Pretty MD Git marketplace (${MARKETPLACE_NAME})..."
      codex plugin marketplace upgrade "${MARKETPLACE_NAME}"
      info "Refreshing ${PLUGIN_SELECTOR}..."
      codex plugin add "${PLUGIN_SELECTOR}"
      info "Pretty MD updated."
      check_node_for_hooks
      print_next_steps
      ;;
    LOCAL)
      local clone_dir="${field1:-/path/to/pretty-md}"
      warn "Marketplace '${MARKETPLACE_NAME}' is already configured from a local clone at: ${clone_dir}"
      info "Your local clone and marketplace configuration were left intact."
      info ""
      info "To update your existing local clone:"
      info "  cd \"${clone_dir}\""
      info "  git pull --ff-only"
      info "  codex plugin add ${PLUGIN_SELECTOR}"
      info ""
      info "Or, to migrate to the managed Git marketplace:"
      info "  codex plugin marketplace remove ${MARKETPLACE_NAME}"
      info "  codex plugin marketplace add ${REPO_SLUG} --ref ${REF}"
      info "  codex plugin add ${PLUGIN_SELECTOR}"
      exit 2
      ;;
    CONFLICT)
      warn "Marketplace '${MARKETPLACE_NAME}' is already configured with a different source (type=${field1:-unknown}, source=${field2:-unknown}${field3:+, ref=${field3}})."
      info "Your existing marketplace configuration was left intact."
      info ""
      info "Inspect it with:"
      info "  codex plugin marketplace list --json"
      info ""
      info "If you want to replace it with ${REPO_SLUG} (${REF}), remove it first and rerun:"
      info "  codex plugin marketplace remove ${MARKETPLACE_NAME}"
      info "  codex plugin marketplace add ${REPO_SLUG} --ref ${REF}"
      info "  codex plugin add ${PLUGIN_SELECTOR}"
      exit 1
      ;;
    NO_JSON_PARSER)
      warn "Marketplace '${MARKETPLACE_NAME}' already exists, and neither node nor python3 is available to inspect its source safely."
      info "Your existing marketplace configuration was left intact."
      info "Inspect 'codex plugin marketplace list --json' and either run:"
      info "  codex plugin marketplace upgrade ${MARKETPLACE_NAME} && codex plugin add ${PLUGIN_SELECTOR}"
      info "or update your existing local clone."
      exit 1
      ;;
    *)
      die "Unable to parse output from 'codex plugin marketplace list --json'. No changes were made."
      ;;
  esac
}

main "$@"
