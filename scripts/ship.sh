#!/bin/sh
# Land a branch onto main, gated on green simple-ci.
#
#   scripts/ship.sh [BRANCH] [--dry-run]
#
# Conventions (adopted from `land`, which does the landing mechanics: lock,
# rebase-if-behind, ff-merge, push, hooks):
# - Run from anywhere: BRANCH defaults to the current worktree's branch, and
#   the merge itself always happens in the main checkout, never here.
# - The main checkout stays on `main`. Do not park it on a holding branch:
#   `land` refuses unless the main repo is on `main`.
# - The exact tree being landed must be CI-green. A branch behind main is
#   rebased before the CI wait, and again if main moves during it, so one run
#   covers the landed tree. If `land` still has to rebase, that tree is gated.
#
# Resolves the branch HEAD's CI tag (commit-<sha>, pushed by the post-commit
# hook) to one job ID and waits for it, lands via `land`, and pushes only on
# pass. Anything else refuses, leaving the branch in place.
set -eu

usage() {
  echo "usage: scripts/ship.sh [BRANCH] [--dry-run]"
}

DRY_RUN=0
BRANCH=""
for arg in "$@"; do
  case "$arg" in
    -h|--help) usage; exit 0 ;;
    --dry-run) DRY_RUN=1 ;;
    -*) echo "ship: unknown flag '$arg'" >&2; usage >&2; exit 2 ;;
    *) if [ -n "$BRANCH" ]; then usage >&2; exit 2; fi; BRANCH="$arg" ;;
  esac
done

if [ -z "$BRANCH" ]; then
  BRANCH=$(git branch --show-current)
fi
if [ "$BRANCH" = "main" ]; then
  echo "ship: refusing to land main onto itself"
  exit 2
fi
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "ship: dirty working tree; commit or stash first"
  exit 2
fi
if ! TIP=$(git rev-parse --verify --quiet "$BRANCH"); then
  echo "ship: unknown branch '$BRANCH'"
  exit 2
fi
AHEAD=$(git rev-list --count "main..$BRANCH")
if [ "$AHEAD" = "0" ]; then
  echo "ship: '$BRANCH' has no commits ahead of main; nothing to land"
  exit 0
fi

LAND_BIN="${LAND_BIN:-land}"
if ! command -v "$LAND_BIN" >/dev/null 2>&1; then
  echo "ship: '$LAND_BIN' not found on PATH; landing needs it"
  exit 1
fi

# Wait by job ID: a tag can name several jobs, and `sci wait TAG` fails then.
# A killed job was superseded, and a live job's empty cells shift the columns.
resolve_job() {
  sci stat -n 100 2>/dev/null | awk -v t="$1" '
    $(NF-1) != t || $2 == "killed" { next }
    $2 == "pass" && pass == "" { pass=$1 }
    ($2 == "running" || $2 == "queued") && live == "" { live=$1 }
    newest == "" { newest=$1 }
    END { print (pass != "" ? pass : live != "" ? live : newest) }'
}

ensure_green() {
  ship_job_id=$(resolve_job "$TAG")
  if [ -n "$ship_job_id" ]; then
    sci wait "$ship_job_id"
    case "$?" in
      0) return 0 ;;
      1) echo "ship: CI $ship_job_id ($TAG) is red; merge refused" >&2; return 1 ;;
    esac
    echo "ship: job $ship_job_id inconclusive; re-pushing $TAG..."
  else
    echo "ship: no CI job for $TAG; pushing tree..."
  fi
  ship_job_id=$(sci push jscadui/test -t "$TAG" --supersede | tail -1)
  echo "ship: waiting for CI job $ship_job_id ($TAG)..."
  sci wait "$ship_job_id" || { echo "ship: CI red or missing for $TAG; merge refused" >&2; return 1; }
}

# `sci push` sends the current directory, so everything runs in the branch's worktree.
WORKTREE=$(git worktree list --porcelain | awk -v b="refs/heads/$BRANCH" '
  /^worktree / { dir = substr($0, 10) }
  $1 == "branch" && $2 == b { print dir }')
if [ -z "$WORKTREE" ]; then
  echo "ship: '$BRANCH' is not checked out in any worktree" >&2
  exit 2
fi
cd "$WORKTREE"
if ! git diff --quiet HEAD; then
  echo "ship: $WORKTREE has uncommitted changes; commit or stash first" >&2
  exit 2
fi

on_main() { git merge-base --is-ancestor main "$BRANCH"; }
set_tip() {
  TIP=$(git rev-parse "$BRANCH")
  TAG="commit-$(git rev-parse --short "$TIP")"
}
set_tip

if [ "$DRY_RUN" = "1" ]; then
  on_main || echo "ship: would rebase $BRANCH onto main first"
  echo "ship: would wait for CI $TAG (branch $BRANCH, $AHEAD commit(s)), then land it"
  exit 0
fi

while :; do
  if ! on_main; then
    echo "ship: rebasing $BRANCH onto main before CI..."
    git rebase main || {
      echo "ship: rebase failed in $WORKTREE; resolve it or run 'git rebase --abort'" >&2
      exit 1
    }
    set_tip
  fi
  echo "ship: waiting for CI $TAG (branch $BRANCH)..."
  ensure_green || exit 1
  if on_main; then break; fi
  echo "ship: main moved during CI"
done
"$LAND_BIN" "$BRANCH"

# `land` rebases a behind branch, which replaces the green tree with a new
# one. Detect that and gate the landed tree too; a red landed tree must be
# investigated or reverted, never left silently.
if [ "$(git rev-parse main)" != "$TIP" ]; then
  echo "ship: land rebased $BRANCH; landed tree differs from green $TAG"
  TAG="commit-$(git rev-parse --short main)"
  echo "ship: waiting for CI $TAG (landed tree)..."
  if ! ensure_green; then
    echo "ship: LANDED TREE $TAG IS RED; investigate or revert main now"
    exit 1
  fi
fi
echo "ship: $BRANCH landed on main, green"
