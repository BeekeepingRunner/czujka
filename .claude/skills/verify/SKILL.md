---
name: verify
description: Verify a Czujka change before calling it done or opening a PR. Runs the checks the changed files need (backend Gradle build with Testcontainers, frontend supply-chain check, lint, format, type check, unit tests and build, and for runtime changes the whole Docker Compose stack with endpoint checks and the Playwright smoke test). Inspects the diff for weakened tests, suppressed checks and broken repo rules, then reports PASS/FAIL with evidence. Use when the user asks to verify, check or test a change, and before every `gh pr create`.
argument-hint: "[quick | full]"
---

# Verify a change

Prove that the change on this branch works. Do not just assume it does. You report on the change. You do not fix
it: if a check fails, report the failure. Fix it only if the user asks, then run `/verify` again.

`$ARGUMENTS` picks the depth:

- empty: the checks the changed files need (see step 2)
- `quick`: only static checks and unit tests, no Docker. The report says the Docker checks were skipped.
- `full`: everything in step 2, including the whole stack, whatever the change touches

Run commands with the Bash tool (Git Bash on Windows), from the repo root unless the command says `cd`.

## 1. Find the change

```bash
git fetch origin main --quiet
base=$(git merge-base HEAD origin/main)
git status --short                      # uncommitted and untracked files belong to the change too
git diff --stat "$base"                 # committed and uncommitted changes against main
git log --oneline "$base"..HEAD
```

Read the whole diff (`git diff "$base"`, plus any untracked files) before running anything. You need it for step 3,
and it tells you which checks apply. Ignore the user's own untracked `.vscode/` folder.

## 2. Run the checks

Choose the rows that match the changed paths. When unsure, run the check. Each check runs for real, and its exit
code and output are the evidence. A check that was not run is never reported as passing.

| Changed paths | Check | Command |
|---|---|---|
| `backend/**` | Build, unit and Testcontainers tests | `cd backend && ./gradlew build` |
| `frontend/**` | npm supply chain ([ADR-0007](../../../docs/adr/0007-npm-supply-chain-checks.md)) | `cd frontend && node scripts/check-supply-chain.mjs && node --test "scripts/*.test.mjs"` |
| `frontend/package*.json` | Clean install with the lockfile, registry signatures | `cd frontend && npm ci && npm audit signatures` |
| `frontend/**` | Lint, format, unit tests, type check and build | `cd frontend && npm run lint && npm run format:check && npm test && npm run build` |
| `compose.yaml`, any `Dockerfile`, `nginx.conf`, `backend/src/main/**`, `frontend/src/**`, runtime dependencies | Whole stack, endpoints and smoke test | see "Live checks" below |
| `.github/workflows/**`, Dockerfiles, `compose.yaml` | Pins ([ADR-0006](../../../docs/adr/0006-dependency-supply-chain.md)) | read the diff: every `uses:` has a 40-character SHA and a `# vX.Y.Z` comment, every image has `tag@sha256:` |
| Only `*.md` or `docs/**` | Nothing to build. Check that relative links point to files that exist | read the diff |

`npm run build` runs `tsc -b`, so it is the frontend type check. On the backend, `./gradlew build` compiles and
runs all tests, and where `backend/gradle/verification-metadata.xml` exists it also verifies every dependency.

### Live checks

Run these when the change reaches the running app, and always with `full`.

```bash
docker compose up --build --detach --wait
# The backend has no healthcheck. Wait until ingestion has stored the mock events (up to 2 minutes), as CI does.
for i in $(seq 240); do curl -fsS http://localhost:8080/api/events | jq -e 'length > 0' > /dev/null 2>&1 && break; sleep 0.5; done
curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' http://localhost:8080/api/events                  # 200 application/json
curl -sS -w '\n%{http_code} %{content_type}\n' 'http://localhost:8080/api/events?bbox=not,a,bbox'           # 400 application/problem+json
cd frontend && npm run test:e2e                                                                             # first time: npx playwright install chromium
```

- Add a `curl` for each endpoint or parameter the change adds or changes: one valid request and one invalid one.
  Invalid input must return `400` with a problem body, never `500`.
- A UI change also gets a browser check, because tests miss a blank or broken map. Use the `claude-in-chrome`
  skill: open http://localhost:8080 in a new tab, try what changed, read the console with
  `read_console_messages`, and take a screenshot as evidence.
- Afterwards, stop the stack only if you started it: `docker compose down`. Never pass `--volumes` unless you
  created the volume in this run.
- If `docker` fails with "timed out dialing Hyper-V socket", Rancher Desktop needs a restart. Ask the user before
  restarting it. Until then, the Docker checks are **BLOCKED**, not passed.

### When a check fails

- Read the failure and quote the lines that matter (the failing test, assertion, file and line). Do not quote only
  the summary.
- Run a failing test once more on its own. If it passes the second time, report it as **FLAKY** with both runs.
  Never call it a pass.
- "Dependency verification failed" in Gradle (once dependency verification is set up): follow "Dependencies and supply chain" in CLAUDE.md. A changed
  checksum for a version already listed, or a signature that does not match, is reported as a blocker and never
  regenerated.
- Never make a check pass by changing it: no skipped tests, no raised timeouts or retries, no disabled lint rules,
  no new allowlist entries.

## 3. Inspect the diff

A green run only counts if the checks still test what they did before. Look through the diff against `$base` for
the patterns below. Grep helps you find candidates (`git diff "$base" -U0 | grep -nE '<pattern>'`), but read each hit
in context before reporting it.

**Weakened tests**

- Tests deleted or renamed away: compare removed and added `@Test`, `@ParameterizedTest`, `it(` and `test(` lines.
  Fewer tests needs a reason in the PR.
- Tests switched off: `@Disabled`, `assumeTrue`/`assumeFalse`, `.skip`, `.todo`, `xit`, `describe.skip`, or a
  focused `.only` that silently skips the rest.
- Weaker assertions: an exact value replaced by `isNotNull`, `isNotEmpty`, `toBeTruthy`, `toBeDefined`,
  `hasSizeGreaterThan(0)` or `toBeGreaterThan(0)`. An `assertThat` or `expect` with no matcher. A removed `verify(...)`
  or `assertThrows`.
- Expected values changed to match the new output, with no change in requirements that explains it. This is the
  most common way to make a test pass without fixing anything. Check each changed expected value against the
  requirement, not against the code.
- Test data changed so that an edge case disappears: coordinates, times, `ends_at IS NULL` events, malformed records.
  Coordinate order is longitude, latitude. A swapped pair often still passes, so check it.
- More mocking where there was a real dependency, such as spatial SQL tested with a mock instead of Testcontainers
  PostGIS.
- Raised timeouts, added `retries`, a changed `forbidOnly` or a changed Playwright `expect` timeout.
- Fixtures under `src/test/resources/<source>/` edited by hand instead of replaced with a new saved sample.

**Suppressed checks**

- `oxlint-disable`, `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `as any`, `as unknown as`, new
  `.prettierignore` entries, or `@SuppressWarnings` with no comment that explains it.
- Gradle: excluded tests (`exclude`, `filter`, `-x test`, `ignoreFailures`), lowered checks, `ignored-keys` or
  `trusted-artifacts` in `verification-metadata.xml`.
- CI: a removed step, `continue-on-error`, `|| true`, wider `paths-ignore` or `permissions`, a tag where a SHA was.
- npm: changes to `.npmrc`, to `check-supply-chain.mjs` or its allowlists, or flags such as `--ignore-scripts=false`.

**Repo rules** (CLAUDE.md and REVIEW.md)

- An applied Flyway migration was edited, rather than added as a new `V<n>__`. Check with
  `git diff "$base" --diff-filter=M --name-only -- 'backend/src/main/resources/db/migration/'`.
- An accepted ADR was edited, rather than superseded by a new one.
- External text rendered as HTML (`innerHTML`, `dangerouslySetInnerHTML`). SQL built by concatenating strings.
- New logic with no test. Name the untested branch or input.

**Mutation spot check** (with `full`, or when tests changed together with the code). For the most important logic
the change adds, check that a test would catch it breaking. Only do this on a file with no uncommitted changes
you did not make. Introduce one plausible bug (flip a comparison, swap `lon` and `lat`, drop a filter), run the
targeted test, then restore the file with `git checkout -- <file>` and confirm `git status` is as before. A test
that still passes is a coverage gap, and you report it with the bug you tried.

## 4. Report

Reply in this shape. Keep evidence short, but make it real output: the summary line, the test count, the failing
assertion, the HTTP status.

```
## Verify: PASS | FAIL | BLOCKED

Change: <branch>, <n> commits + <uncommitted?> vs main (<base short sha>), touching <areas>

| Check | Command | Result | Evidence |
|---|---|---|---|
| Backend build | ./gradlew build | PASS | BUILD SUCCESSFUL in 1m 12s, 48 tests, 0 failed |
| Frontend lint | npm run lint | FAIL | src/map/Map.tsx:42 no-unused-vars `bbox` |
| Smoke test | npm run test:e2e | SKIPPED | quick mode |

### Diff findings
- **Blocker** `path:line`: what is wrong, and why it weakens the check. Quote the before and after lines.
- **Should fix** / **Nit**: …
(or "None found", followed by what you looked for)

### Not verified
What was skipped or blocked and why, for example "no browser check: the change has no UI".
```

The verdict:

- **PASS** only if every check that applies ran and passed and there are no Blocker findings.
- **FAIL** if any check failed or there is a Blocker finding.
- **BLOCKED** if a required check could not run (Docker down, no network). Say what is needed to unblock it.

Copy the table into the "How it was tested" section of the PR. Never write that a check passed when the table
does not show it.
