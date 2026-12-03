#!/usr/bin/env bash
# Bootstrap or repair the img2threejs workspace. Safe to re-run: every step checks first.
#
#   npm run setup            (or: bash scripts/setup.sh)
#
# Pins (override via environment, see .env.example):
#   IMG2THREEJS_REF  skill release tag or full SHA        (default v2.0.1)
#   STUDIO_REF       img2threejs-showcase commit to use    (default: the commit this workspace was built on)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

IMG2THREEJS_REF="${IMG2THREEJS_REF:-v2.0.1}"
STUDIO_REF="${STUDIO_REF:-d5402fb792b9a88788137342eabd101ddaf47a93}"
SKILL_REPO="https://github.com/img2threejs/img2threejs.git"
STUDIO_REPO="https://github.com/img2threejs/img2threejs-showcase.git"

log()  { printf '[setup] INFO  %s\n' "$*" >&2; }
warn() { printf '[setup] WARN  %s\n' "$*" >&2; }
die()  { printf '[setup] ERROR %s\n' "$*" >&2; exit 1; }

# --- 1. Prerequisites ----------------------------------------------------------------------------
command -v git >/dev/null || die "git is required"
command -v node >/dev/null || die "Node.js >= 20 is required (the studio targets Node 20)"
node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' \
  || die "Node.js >= 20 required, found $(node -v)"
command -v python3 >/dev/null || die "python3 >= 3.10 is required (the forge scripts are stdlib-only)"
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' \
  || die "python3 >= 3.10 required, found $(python3 --version)"

# --- 2. Pinned checkouts -------------------------------------------------------------------------
# checkout_pinned <dir> <repo> <ref>: shallow-clone if missing, then move to <ref> unless the
# working tree has local edits (studio/ accumulates your models, so it is never force-reset).
checkout_pinned() {
  local dir="$1" repo="$2" ref="$3"
  if [ ! -d "$dir/.git" ]; then
    log "cloning $repo → $dir"
    git clone --quiet --depth 1 "$repo" "$dir"
  fi
  local want have
  if [[ "$ref" =~ ^v[0-9] ]]; then
    git -C "$dir" fetch --quiet --depth 1 origin tag "$ref" || die "cannot fetch tag $ref"
    want="$(git -C "$dir" rev-parse "$ref^{commit}")"
  else
    git -C "$dir" cat-file -e "$ref^{commit}" 2>/dev/null \
      || git -C "$dir" fetch --quiet --depth 1 origin "$ref" || die "cannot fetch $ref"
    want="$(git -C "$dir" rev-parse "$ref^{commit}")"
  fi
  have="$(git -C "$dir" rev-parse HEAD)"
  if [ "$have" = "$want" ]; then
    log "$dir already at $ref"
  elif [ -n "$(git -C "$dir" status --porcelain)" ]; then
    warn "$dir has local changes; leaving it at ${have:0:12} instead of $ref"
  else
    git -C "$dir" -c advice.detachedHead=false checkout --quiet "$want"
    log "$dir → $ref"
  fi
}

mkdir -p vendor models
checkout_pinned vendor/img2threejs "$SKILL_REPO" "$IMG2THREEJS_REF"
checkout_pinned studio "$STUDIO_REPO" "$STUDIO_REF"

# --- 3. Node dependencies ------------------------------------------------------------------------
# npm writes node_modules/.package-lock.json on install; a newer package-lock.json means stale deps.
needs_install() { [ ! -f "$1/node_modules/.package-lock.json" ] || [ "$1/package-lock.json" -nt "$1/node_modules/.package-lock.json" ]; }

if needs_install studio; then
  log "installing studio dependencies (npm ci)"
  (cd studio && npm ci --no-audit --no-fund --loglevel=error)
else
  log "studio dependencies up to date"
fi

if needs_install "$ROOT"; then
  log "installing workspace tooling (playwright)"
  npm install --no-audit --no-fund --loglevel=error
else
  log "workspace tooling up to date"
fi

# Headless Chromium for the export runner; a no-op when the matching build is already cached.
log "ensuring Playwright Chromium is installed"
npx --no-install playwright install chromium >/dev/null

# --- 4. Claude Code skill links ------------------------------------------------------------------
# Project-scoped: only sessions opened in this folder see the skill. -n replaces an existing
# directory symlink instead of creating a link inside it.
mkdir -p .claude/skills
if [ -e .claude/skills/img2threejs ] && [ ! -L .claude/skills/img2threejs ]; then
  die ".claude/skills/img2threejs exists and is not a symlink; move it away and re-run"
fi
ln -sfn ../../vendor/img2threejs .claude/skills/img2threejs
log "skill linked: .claude/skills/img2threejs → vendor/img2threejs"

# The forge test-suite's TypeScript gates need the studio path; Claude Code injects this env.
if [ ! -f .claude/settings.local.json ]; then
  printf '{\n  "env": {\n    "IMG2THREEJS_SHOWCASE_ROOT": "%s/studio"\n  }\n}\n' "$ROOT" > .claude/settings.local.json
  log "wrote .claude/settings.local.json (IMG2THREEJS_SHOWCASE_ROOT)"
fi

# --- 5. Optional img2 plugins (global, opt-in) ---------------------------------------------------
# The harness writes outside this folder (~/.img2, ~/.local/bin/img2, every detected agent's skills
# dir, and permissions.additionalDirectories in ~/.claude/settings.json), so it only runs when asked:
#   IMG2_PLUGINS="character" npm run setup
IMG2_HOME_DIR="${IMG2_HOME:-$HOME/.img2}"
img2_cli() { NO_COLOR=1 npx --yes @img2threejs/img2@latest "$@"; }
plugin_registered() { [ -f "$IMG2_HOME_DIR/plugins.json" ] && grep -q "\"id\": *\"$1\"" "$IMG2_HOME_DIR/plugins.json"; }

if [ -n "${IMG2_PLUGINS:-}" ]; then
  if [ ! -d "$IMG2_HOME_DIR/harness" ]; then
    [ -f "$HOME/.claude/settings.json" ] && cp -p "$HOME/.claude/settings.json" "$HOME/.claude/settings.json.pre-img2.bak" \
      && log "backed up ~/.claude/settings.json → settings.json.pre-img2.bak"
    log "installing the img2 plugin harness into $IMG2_HOME_DIR"
    img2_cli install --yes >/dev/null
  fi
  for plugin in $IMG2_PLUGINS; do
    if plugin_registered "$plugin"; then
      log "img2 plugin '$plugin' already registered"
    else
      log "adding img2 plugin '$plugin'"
      img2_cli add "$plugin" --yes >/dev/null
    fi
  done
fi

# The registry decides which profiles the pipeline can start; report it whether or not we installed.
profiles="$(python3 vendor/img2threejs/forge/state.py init --help | sed -n 's/.*--profile {\([^}]*\)}.*/\1/p' | head -1)"
log "img2threejs profiles available: ${profiles:-unknown}"

# --- 6. Summary ----------------------------------------------------------------------------------
skill_version="$(sed -n 's/^version:[[:space:]]*//p' vendor/img2threejs/SKILL.md | head -1)"
log "img2threejs skill v${skill_version} ready; studio at $(git -C studio rev-parse --short HEAD)"
if [ -x /Applications/Blender.app/Contents/MacOS/Blender ] || [ -n "${BLENDER_BIN:-}" ] || command -v blender >/dev/null; then
  log "Blender found: FBX export available"
else
  warn "Blender not found: FBX export disabled (GLB/glTF/OBJ/STL/PLY/USDZ still work)"
fi
log "start a NEW Claude Code session in this folder so it loads the skill, then run /make-model"
