#!/usr/bin/env bash
# Build the site and publish dist/ to the gh-pages branch of origin.
#
#   npm run deploy                 # base path from the origin repo name (/tajmashed/)
#   BASE=/ npm run deploy          # e.g. for a custom domain
#   REMOTE=upstream npm run deploy
#
# The gh-pages branch is a single orphan commit, force-pushed each time (no history:
# every deploy carries a ~1 MB bundle). Its commit message records the source commit.
# In the repo settings, set Pages → Source to "Deploy from a branch", gh-pages, / (root).
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

REMOTE="${REMOTE:-origin}"
BRANCH="${BRANCH:-gh-pages}"
REMOTE_URL="$(git remote get-url "$REMOTE")"
REPO_NAME="$(basename -s .git "$REMOTE_URL")"
BASE="${BASE:-/$REPO_NAME/}"
SRC_REV="$(git describe --always --dirty)"

if [[ "$SRC_REV" == *-dirty ]]; then
  echo "warning: the working tree has uncommitted changes; they will be deployed." >&2
  git status --short >&2
fi

echo "Building $SRC_REV with base $BASE ..."
npx tsc --noEmit
npx vite build --base="$BASE" --emptyOutDir

# GitHub Pages runs Jekyll on branch deploys, which drops files and folders
# starting with "_"; .nojekyll switches it off.
touch dist/.nojekyll

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cp -r dist/. "$TMP/"

git -C "$TMP" init -q -b "$BRANCH"
git -C "$TMP" add -A
git -C "$TMP" commit -q -m "deploy: $SRC_REV"
echo "Pushing to $REMOTE_URL $BRANCH ..."
git -C "$TMP" push -f "$REMOTE_URL" "HEAD:$BRANCH"

echo "Done: deployed $SRC_REV to $BRANCH."
