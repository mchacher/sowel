---
name: sowel-release
description: |
  Creates a new Sowel release. Use when:
  - User asks to "release", "tag", "publish", "deploy a new version"
  - User says "créer une release", "publier", "tagger"
  Release-notes check, version bump via PR, tag on main, CI/CD monitoring.
disable-model-invocation: true
argument-hint: "<version> (e.g., 1.1.0, 1.0.1)"
---

# Sowel Release Workflow

Release version: $ARGUMENTS

Follow EVERY step below IN ORDER. Each step has a CHECK — verify before proceeding.

Main is protected (ruleset: PR required, no direct push, linear history). A release is therefore a **PR merge followed by a tag on main**. Do not try to push the release commit directly to main.

Do NOT cut a release whose only content is a plugin registry bump — registry changes propagate on merge, no Sowel version needed.

---

## Step 1: Validate Arguments

Parse the version from `$ARGUMENTS`. It must be a valid semver (e.g., `1.1.0`, `1.0.1`).

If no version is provided, read `package.json` current version, suggest the next minor bump, and ask the user to confirm.

> **CHECK**: Version number is confirmed.

---

## Step 2: Pre-flight Checks

```bash
git checkout main && git pull
git status --porcelain      # must be empty

npm run validate
```

`validate` is the CI set, in one command: `typecheck`, `typecheck:tests`, `lint`,
`format:check`, the backend suite, then the UI's own lint, typecheck and tests.
Run it rather than a hand-picked subset — the two checks people forget,
`typecheck:tests` (#834) and `format:check`, both fail the pull request.

Then the upgrade trial, from the last release to this commit (one to two minutes,
see `scripts/upgrade-trial/README.md`):

```bash
git fetch --tags && npm run test:upgrade
```

The `upgrade-trial` job of `release.yml` runs it again on the tag, and a red one
stops the release before any image is built. Found here, it costs a pull request
instead of a new tag. A difference made on purpose is announced in
`scripts/upgrade-trial/expected.json`, and is worth a line in the release notes.

**ALL must pass with ZERO errors.** If any check fails, STOP and fix before proceeding.

> **CHECK**: On up-to-date main, clean tree, all checks pass.

---

## Step 3: Release Notes (MANDATORY — spec 108)

The `verify-release-notes` job in `.github/workflows/release.yml` fails the whole build if the tagged commit lacks the anchors below. Write the notes BEFORE tagging:

1. List everything shipped since the last release: `git log v<last>..main --oneline --no-merges`. The notes must cover **all** merged PRs in that range, not just the latest change.
2. Add a `### vX.Y.Z — YYYY-MM-DD { #vX-Y-Z }` block under the matching minor section in **both** `docs/release-notes.md` and `docs/release-notes.fr.md`. The explicit `{ #vX-Y-Z }` anchor is required (the in-app UpdatesSheet links to it).
3. **Thank the contributors.** List the pull requests merged since the last tag by anyone but the maintainer and the bots:

```bash
gh pr list --state merged --base main --limit 200 \
  --search "merged:>$(git log -1 --format=%cI v<last>) -author:mchacher -author:app/dependabot" \
  --json number,title,author --jq '.[] | "@\(.author.login) #\(.number) \(.title)"'
```

If the list is not empty, the block ends with one line naming **every** author with **all** their pull requests, registry and docs ones included, in both files:

- EN: `- Thanks to @alice (#101, #104) and @bob (#102).`
- FR: `- Merci à @alice (#101, #104) et @bob (#102).`

The same `verify-release-notes` job also runs `bash scripts/check-specs-index.sh released`
(spec 167): no spec folder shipped in this release may still read `Unreleased` in
`docs/specs-index.md` or `docs/specs-index.fr.md`. It costs nothing to run now,
and it fails the release AFTER the tag is pushed:

```bash
bash scripts/check-specs-index.sh released
```

Recovery is the same as a missing anchor: fix the rows, amend the release commit,
`git tag -f vX.Y.Z && git push --force origin vX.Y.Z`.

> **CHECK**: Both release-notes files have the new block with the `{ #vX-Y-Z }` anchor,
> every contributor of the list is thanked with their pull requests,
> and `check-specs-index.sh released` passes.

---

## Step 4: Release PR

```bash
git checkout -b release/v<version>
# Bump "version" in package.json AND ui/package.json
# Stage the bumps together with the release-notes entries
git add package.json ui/package.json docs/release-notes.md docs/release-notes.fr.md
git commit -m "release: v<version>"
git push -u origin release/v<version>
gh pr create --title "release: v<version>" --body "Version bump + release notes for v<version>"
```

Present the PR and **wait for explicit user approval before merging**. Merge so that the release commit lands on main with the exact files above (linear history: rebase or squash merge).

> **CHECK**: Release PR merged. `git log origin/main -1` shows the `release: v<version>` commit.

---

## Step 5: Tag the On-Main Commit

Tag the merged commit **on main** (never the branch-side commit):

```bash
git checkout main && git pull
git log -1                       # must be "release: v<version>"
git tag v<version>
git push origin v<version>
```

> **CHECK**: Tag pushed. Verify with `git tag -l | tail -3`.

Note: `scripts/release.sh` predates the main protection ruleset (it commits and pushes to main directly, which is now rejected). Use the PR flow above.

---

## Step 6: Monitor CI/CD

After pushing the tag, GitHub Actions will:

1. Verify release notes anchors and that no shipped spec still reads `Unreleased` (fails fast if either is missing — recovery: fix it, amend, `git tag -f v<version> && git push --force origin v<version>`)
2. Run CI checks (typecheck, lint, tests) and the upgrade trial from the previous release
3. Build Docker images (amd64 + arm64) in parallel and push `ghcr.io/mchacher/sowel:<version>` and `:<version>-arm64`
4. Promote the two into one multi-arch `:<version>`, then point `:latest` at it
5. Create the GitHub Release with changelog

```bash
gh run list --limit 3
gh run view <run-id> --log-failed   # if it fails
```

Do NOT poll in a fire-and-forget background loop; check directly, then act.

**If the arm64 build fails** (#764): steps 4 and 5 are skipped on purpose, so `:latest` and the GitHub Release are withheld and no instance is told about a version half the fleet cannot pull. The `arm64-required` job turns the run red so this never reads as a success. Recover with **Re-run all jobs** on that run. Do NOT dispatch the workflow on the tag: the dispatch path resolves the version from `test_tag`, so it builds test images and publishes nothing under the tag's own version.

> **CHECK**: GitHub Actions workflow completed successfully.

---

## Step 7: Verify Release

```bash
gh release view v<version>
docker pull ghcr.io/mchacher/sowel:<version>
docker run --rm ghcr.io/mchacher/sowel:<version> node -e "console.log(require('./package.json').version)"
```

Report to user:

```
Release v<version> publiée :
- GitHub Release: https://github.com/mchacher/sowel/releases/tag/v<version>
- Docker: ghcr.io/mchacher/sowel:<version> (amd64 + arm64)
- Release notes: https://docs.sowel.org/release-notes/#v<x>-<y>-<z>
```

> **CHECK**: Release, Docker images and release-notes link are live.

Releasing does NOT authorize deploying to the production host — that always requires an explicit, separate user go-ahead.
