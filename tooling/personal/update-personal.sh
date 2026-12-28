#!/usr/bin/env bash
# Rebuild ZenNotes with the personal commits on this branch and install it.
#
#   tooling/personal/update-personal.sh            # latest upstream release
#   tooling/personal/update-personal.sh 2.84.0     # a specific release
#   tooling/personal/update-personal.sh --no-install 2.84.0
#
# Steps: rebase the personal commits onto the release tag, run the keymap
# tests, build the renderer, swap it into the official macOS release's
# app.asar (fixing the asar integrity hash), ad-hoc sign, and replace
# /Applications/ZenNotes.app (the old one goes to the Trash).
#
# Why patch the release instead of electron-builder: packaging locally runs
# out of memory collecting the workspace dependencies. Only the renderer
# carries personal changes, so the official main/preload are reused as-is,
# which is only valid when the branch sits exactly on the release tag.
set -euo pipefail

INSTALL=1
if [[ "${1:-}" == "--no-install" ]]; then INSTALL=0; shift; fi

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
UPSTREAM_SLUG="ZenNotes/zennotes"
APP_ID="com.adibhanna.zennotes"
TARGET="/Applications/ZenNotes.app"
PERSONAL_TESTS=(
  src/lib/personal-vim-mappings.test.ts
  src/lib/personal-smooth-scroll.test.ts
  src/lib/cm-vim-display-line.test.ts
  src/lib/cm-vim-half-page-motion.test.ts
)

step() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

# The repo builds on Node 22 (CI uses 22); newer Node crashes the tooling.
if [[ -d /opt/homebrew/opt/node@22/bin ]]; then
  export PATH="/opt/homebrew/opt/node@22/bin:$PATH"
fi
[[ "$(node -v)" == v22.* ]] || die "need Node 22 (brew install node@22), found $(node -v)"
command -v gh >/dev/null || die "need the GitHub CLI (gh)"

cd "$REPO"
[[ -z "$(git status --porcelain)" ]] || die "working tree not clean; commit or stash first"
git remote get-url upstream >/dev/null 2>&1 \
  || git remote add upstream "https://github.com/$UPSTREAM_SLUG.git"

step "Fetching upstream"
git fetch --quiet upstream
git fetch --quiet upstream --tags

VERSION="${1:-}"
if [[ -z "$VERSION" ]]; then
  VERSION="$(gh release view --repo "$UPSTREAM_SLUG" --json tagName --jq .tagName)"
fi
VERSION="${VERSION#v}"
TAG="v$VERSION"
git rev-parse --verify --quiet "$TAG^{commit}" >/dev/null || die "no tag $TAG upstream"

case "$(uname -m)" in
  arm64) ARCH=arm64 ;;
  x86_64) ARCH=x64 ;;
  *) die "unsupported architecture $(uname -m)" ;;
esac

step "Rebasing personal commits onto $TAG"
BASE="$(git merge-base HEAD upstream/main)"
echo "personal commits:"
git log --oneline "$BASE..HEAD"
if ! git rebase --onto "$TAG" "$BASE"; then
  die "rebase conflict. Resolve it, run 'git rebase --continue', then rerun this script."
fi

step "Installing dependencies"
npm install --no-audit --no-fund

step "Running keymap tests"
(cd packages/app-core && npx vitest run "${PERSONAL_TESTS[@]}")

step "Building the renderer"
(cd apps/desktop && npm run build)
BUILT="$REPO/apps/desktop/out/renderer"
grep -rqs zenPersonal "$BUILT" || die "personal mappings missing from the build"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/zennotes-personal.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

step "Downloading official $TAG ($ARCH)"
ZIP="ZenNotes-$VERSION-mac-$ARCH.zip"
mkdir "$WORK/dl"
gh release download "$TAG" --repo "$UPSTREAM_SLUG" --pattern "$ZIP" --dir "$WORK/dl"
ditto -x -k "$WORK/dl/$ZIP" "$WORK/app"
APP="$WORK/app/ZenNotes.app"
RES="$APP/Contents/Resources"
[[ -f "$RES/app.asar" ]] || die "no app.asar in $ZIP"

step "Swapping in the personal renderer"
ASAR_PKG="$REPO/node_modules/@electron/asar"
ASAR="node $ASAR_PKG/bin/asar.js"
$ASAR extract "$RES/app.asar" "$WORK/asar"
[[ -d "$WORK/asar/out/renderer" ]] || die "unexpected app.asar layout (no out/renderer)"
rm -rf "$WORK/asar/out/renderer"
rsync -a --exclude '*.map' "$BUILT/" "$WORK/asar/out/renderer/"

# Keep whatever the release kept outside the archive.
UNPACK=""
if [[ -d "$RES/app.asar.unpacked/node_modules" ]]; then
  dirs=()
  for d in "$RES"/app.asar.unpacked/node_modules/*; do
    name="node_modules/$(basename "$d")"
    if [[ "$name" == node_modules/@* ]]; then
      for s in "$d"/*; do dirs+=("$name/$(basename "$s")"); done
    else
      dirs+=("$name")
    fi
  done
  # Braces only expand with two or more entries; "{one}" matches nothing.
  UNPACK="$(IFS=,; echo "${dirs[*]}")"
  if (( ${#dirs[@]} > 1 )); then UNPACK="{$UNPACK}"; fi
  mv "$RES/app.asar.unpacked" "$WORK/unpacked"
fi
rm -rf "$RES/app.asar" "$RES/app.asar.unpacked"
if [[ -n "$UNPACK" ]]; then
  $ASAR pack "$WORK/asar" "$RES/app.asar" --unpack-dir "$UNPACK"
  # asar drops the executable bit on unpacked files (font-list's helper needs
  # it), so check the contents match and put the release's own copy back.
  diff -r "$WORK/unpacked" "$RES/app.asar.unpacked" \
    || die "unpacked files differ from the release"
  rm -rf "$RES/app.asar.unpacked"
  ditto "$WORK/unpacked" "$RES/app.asar.unpacked"
else
  $ASAR pack "$WORK/asar" "$RES/app.asar"
fi

step "Updating the asar integrity hash and signing"
HASH="$(node -e "
  const asar = require(process.argv[1]);
  const { createHash } = require('crypto');
  const { headerString } = asar.getRawHeader(process.argv[2]);
  console.log(createHash('sha256').update(headerString).digest('hex'));
" "$ASAR_PKG" "$RES/app.asar")"
/usr/libexec/PlistBuddy -c "Set :ElectronAsarIntegrity:Resources/app.asar:hash $HASH" \
  "$APP/Contents/Info.plist"
codesign --force --deep --sign - "$APP"
codesign --verify --deep "$APP"

if [[ "$INSTALL" -eq 0 ]]; then
  OUT="$REPO/dist/personal/ZenNotes.app"
  rm -rf "$OUT" && mkdir -p "$(dirname "$OUT")"
  ditto "$APP" "$OUT"
  step "Built $TAG with personal mappings: $OUT (not installed)"
  exit 0
fi

step "Installing to $TARGET"
osascript -e "tell application id \"$APP_ID\" to quit" >/dev/null 2>&1 || true
for _ in $(seq 1 40); do
  pgrep -f 'ZenNotes.app/Contents/MacOS/ZenNotes$' >/dev/null || break
  sleep 0.5
done
pgrep -f 'ZenNotes.app/Contents/MacOS/ZenNotes$' >/dev/null && die "ZenNotes did not quit; close it and rerun"
if [[ -d "$TARGET" ]]; then
  osascript -e "tell application \"Finder\" to delete POSIX file \"$TARGET\"" >/dev/null
fi
ditto "$APP" "$TARGET"
xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true
open -a "$TARGET"

step "Installed ZenNotes $VERSION with personal mappings"
echo "The rebase rewrote this branch; push it with: git push --force-with-lease origin HEAD"
