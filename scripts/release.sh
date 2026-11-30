#!/usr/bin/env bash
# Cuts a FretCharts release: bumps package.json, tags, pushes, and waits
# for the Release CLI workflow to publish it.
#
#   scripts/release.sh <patch|minor|major|X.Y.Z[-pre]> [--no-wait] [--skip-checks]
#
# Steps:
#   1. Preflight: on main, no uncommitted tracked changes, up to date with
#      origin/main, and the new tag doesn't exist locally or on origin.
#   2. Checks (unless --skip-checks): npm ci, typecheck, tests, and a web build.
#   3. `npm version`: bumps package.json + package-lock.json, commits
#      "Release vX.Y.Z", and tags vX.Y.Z on that commit. Because the bump
#      and the tag land in one commit, the release workflow's
#      tag-vs-package.json check can't fail.
#   4. Pushes main and the tag together (atomic: both or neither).
#   5. Waits for the Release CLI run on the tag (unless --no-wait).
#
# Then deploy it from the chord-charts repo: scripts/release.sh vX.Y.Z
set -euo pipefail

usage() {
  sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

die() { echo "error: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

bump=""
wait_for_ci=1
run_checks=1
for arg in "$@"; do
  case "$arg" in
    --no-wait) wait_for_ci=0 ;;
    --skip-checks) run_checks=0 ;;
    -h|--help) usage ;;
    -*) die "unknown option: $arg" ;;
    *) [[ -z "$bump" ]] || usage; bump="$arg" ;;
  esac
done
[[ -n "$bump" ]] || usage
bump="${bump#v}"
if [[ ! "$bump" =~ ^(patch|minor|major)$ && ! "$bump" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  die "version must be patch, minor, major, or X.Y.Z[-prerelease] (got '$bump')"
fi

cd "$(git rev-parse --show-toplevel)"
command -v gh >/dev/null || [[ $wait_for_ci -eq 0 ]] || die "gh CLI not found (needed to watch the release; or pass --no-wait)"

step "Preflight"
branch="$(git branch --show-current)"
[[ "$branch" == "main" ]] || die "not on main (on '${branch:-detached HEAD}')"
git diff --quiet && git diff --cached --quiet || die "uncommitted changes to tracked files; commit or stash them first"
git fetch --quiet origin main --tags --force
[[ "$(git rev-parse HEAD)" == "$(git rev-parse origin/main)" ]] \
  || die "main differs from origin/main; pull or push first"

current="$(node -p 'require("./package.json").version')"
if [[ "$bump" =~ ^(patch|minor|major)$ ]]; then
  # Compute the result without touching any files yet.
  new="$(node -e '
    const [maj, min, pat] = process.argv[1].split("-")[0].split(".").map(Number);
    const kind = process.argv[2];
    console.log(kind === "major" ? `${maj + 1}.0.0` : kind === "minor" ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`);
  ' "$current" "$bump")"
else
  new="$bump"
fi
tag="v$new"
[[ "$new" != "$current" ]] || die "package.json is already at $current"
git rev-parse -q --verify "refs/tags/$tag" >/dev/null && die "tag $tag already exists locally"
[[ -z "$(git ls-remote --tags origin "refs/tags/$tag")" ]] || die "tag $tag already exists on origin"
echo "Releasing $current -> $new"

if [[ $run_checks -eq 1 ]]; then
  step "Install, typecheck, test, build web bundle"
  npm ci
  npm run typecheck
  npm test
  npm run build:web
  # build:web writes web/engine.js, which isn't committed; make sure nothing
  # tracked changed along the way.
  git diff --quiet || die "checks modified tracked files; inspect 'git status'"
fi

step "Bump package.json and tag $tag"
npm version "$new" -m "Release v%s"
[[ "$(node -p 'require("./package.json").version')" == "$new" ]] || die "package.json didn't end up at $new"
[[ "$(git rev-parse "$tag^{commit}")" == "$(git rev-parse HEAD)" ]] || die "$tag doesn't point at the release commit"

step "Push main and $tag"
git push --atomic origin main "$tag"

if [[ $wait_for_ci -eq 1 ]]; then
  step "Waiting for the Release CLI workflow on $tag"
  sha="$(git rev-parse HEAD)"
  run_id=""
  for _ in $(seq 1 30); do
    run_id="$(gh run list --workflow release-cli.yml --branch "$tag" --limit 5 \
      --json databaseId,headSha -q ".[] | select(.headSha == \"$sha\") | .databaseId" | head -n1)"
    [[ -n "$run_id" ]] && break
    sleep 5
  done
  [[ -n "$run_id" ]] || die "no Release CLI run showed up for $tag; check GitHub Actions"
  gh run watch "$run_id" --exit-status --interval 10 \
    || die "Release CLI failed for $tag: gh run view $run_id --log-failed"
  gh release view "$tag" --json url -q .url
fi

cat <<EOF

Released $tag. To deploy it to chords.bitsandfytes.com, from the chord-charts repo:
  scripts/release.sh $tag
EOF
