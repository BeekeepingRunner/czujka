---
name: verify
description: Check the tests in a Czujka change before calling it done or opening a PR. Reads the diff against main to find tests that were weakened to pass (skipped, loosened, expected values bent to match the new output) and new or changed behaviour that no test would catch breaking, then reports each finding with evidence and a test that would close the gap. Use when the user asks to verify a change or check its tests, and before `gh pr create`.
---

# Verify the tests of a change

CI already runs the build, lint, format and type checks, unit tests, supply-chain checks and the smoke test. Do
not repeat them here. This skill answers what CI cannot: **would the tests catch it if this change were wrong?**

Use [REVIEW.md](../../../REVIEW.md) ("Test quality and effectiveness") as the standard, and its severity labels
(Blocker, Should fix, Nit) for findings. Anything else you run or check is up to you, guided by CLAUDE.md and
REVIEW.md. Run a command only when its output decides a finding.

You report; you do not fix. Fix only if the user asks, then run `/verify` again.

## 1. Read the change

```bash
git fetch origin main --quiet
base=$(git merge-base HEAD origin/main)
git status --short              # uncommitted and untracked files are part of the change (ignore the user's .vscode/)
git diff "$base" --stat
git diff "$base"
```

Read the whole diff, production code and tests together. For each production change, write down in one line
what behaviour it adds or changes. That list is what the tests must cover.

## 2. Look for weakened tests

These are changes to tests and test settings that make a check pass without the code being right. Grep helps find
candidates (`git diff "$base" -U0 -- '*Test.java' '*.test.ts' '*.test.tsx' 'frontend/e2e/**'`), but read each one
in context before reporting it.

- **Fewer tests:** removed `@Test`, `@ParameterizedTest`, `it(` or `test(` lines, deleted test files, fewer
  parameterized cases. Count the removed ones against the added ones.
- **Tests switched off:** `@Disabled`, `assumeTrue`/`assumeFalse`, `.skip`, `.todo`, `xit`, `describe.skip`, a
  stray `.only`, or a test excluded in `build.gradle.kts` (`exclude`, `filter`, `ignoreFailures`).
- **Looser assertions:** an exact value replaced by `isNotNull`, `isNotEmpty`, `toBeTruthy`, `toBeDefined`,
  `hasSizeGreaterThan(0)` or `toBeGreaterThan(0)`. `isEqualTo` turned into `contains`. An `assertThat` or `expect`
  with no matcher. A removed `verify(...)`, `assertThrows` or status/problem-body check.
- **Expected values bent to the output:** an expected value changed in the same diff as the code it tests. Each
  one needs a reason in the requirement (the roadmap item, the issue, the PR text), not just "the code now
  returns this". Without one, it is a Blocker.
- **Easier test data:** edge cases removed, such as boundary coordinates, a null `ends_at`, malformed records,
  invalid `bbox` values or empty responses. Fixtures in `src/test/resources/<source>/` edited by hand instead of
  replaced with a new saved sample.
- **More mocking:** a real dependency replaced with a mock, especially spatial or time-based SQL that is no
  longer tested against PostGIS in Testcontainers.
- **More slack:** raised timeouts, added `retries`, a changed `forbidOnly`, longer Playwright `expect` timeouts,
  `Thread.sleep` added to make a race go away.

## 3. Look for missing tests

For each behaviour on your list from step 1, find the test that checks it. Name the test, or record a gap. Pay
most attention to what REVIEW.md says breaks quietly in this project:

- **Coordinate order** (longitude, latitude): a swapped pair often still passes, so a test needs asymmetric
  coordinates that would fail if swapped.
- **Time:** `Instant`/`TIMESTAMPTZ`, "active" events with and without `ends_at`, and the boundary instant itself.
- **Invalid input** returns `400` with a problem body, never `500`. Each new parameter needs an invalid case.
- **Data sources:** a stable `externalId` (re-fetching updates instead of duplicating), malformed records skipped
  without failing the batch, a failing source not breaking the others, and the `enabled` switch.
- **Untrusted text** stays text in the UI (no `innerHTML`), and only `http(s)` source links are allowed.
- **The JSON shape** matches `frontend/src/api/events.ts`.

Also look at the tests that were added. A test proves nothing if it would pass against the old code, or if it
derives its expected value from the implementation (calling the same helper or copying the same formula).

## 4. Prove it where it matters

For the riskiest behaviour, or when you can't tell how strong a test is, run a mutation check instead of arguing
about it. Plant one plausible bug, such as a flipped comparison, swapped `lon`/`lat`, a dropped filter or an
off-by-one at a boundary. Then run only the test that should catch it:

```bash
cd backend && ./gradlew test --tests 'pl.czujka.event.BoundingBoxTest'     # backend
cd frontend && npx vitest run src/map/eventPopup.test.ts                    # frontend
```

Then restore the file with `git checkout -- <file>` and check that `git status` is as before. Only mutate a file
that has no uncommitted changes, so restoring it loses nothing. A test that still passes with the bug is a
confirmed gap. Report the bug you planted.

Backend tests need Docker for Testcontainers. If Docker is not running, say so and mark the finding as
unconfirmed. Don't drop it.

## 5. Report

```
## Verify: PASS | FAIL

Change: <branch> vs main (<base short sha>), <what it does in one line>

### Behaviour and its tests
| Behaviour | Test | Verdict |
|---|---|---|
| bbox rejects min > max | BoundingBoxTest.rejectsEmptyOrInvertedBoxes | covered (mutation: flipped `<` caught) |
| events filtered by ends_at | none | gap |

### Findings
- **Blocker** `path:line`: what was weakened or is missing, with the before and after lines quoted.
  **Failure scenario:** a concrete wrong implementation that the tests would let through.
  **Test to add:** the test that would catch it.
- **Should fix** / **Nit**: …
(or "None", and what you checked)

### Not checked
What you did not look at or could not confirm, and why.
```

**PASS** means there are no Blocker findings. As REVIEW.md asks, mark each finding as confirmed (by a mutation
run or by the diff itself) or possible. Never call a behaviour covered unless you found the test.
