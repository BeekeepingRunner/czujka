---
name: verify
description: Check the tests in a Czujka change before calling it done or opening a PR. Reads the diff against main to find tests that were weakened to pass and new or changed behaviour that no test would catch breaking, proves the gaps with a mutation check, and reports each finding with evidence and a test that would close the gap. Use when the user asks to verify a change or check its tests, and before `gh pr create`.
---

# Verify the tests of a change

CI already runs the build, lint, type checks, tests and smoke test, so do not repeat them. This skill answers what
CI cannot: **would the tests catch it if this change were wrong?**

The rules are in [REVIEW.md](../../../REVIEW.md). "Tests" and its "Signs of a weakened test" say what makes a test
weak or missing, the other "What to check" sections say what each kind of change must get right, and "Findings"
says how to label and write what you find. This file is only the procedure. Anything else you run or check is up
to you, guided by CLAUDE.md and REVIEW.md. You report; you do not fix, unless the user asks.

## 1. Read the change

```bash
git fetch origin main --quiet
base=$(git merge-base HEAD origin/main)
git status --short              # uncommitted and untracked files are part of the change, apart from editor folders such as .vscode/
git diff "$base" --stat
git diff "$base"
```

Read the whole diff, production code and tests together. For each production change, write down in one line what
behaviour it adds or changes. Add the REVIEW.md "What to check" rules it touches (for example coordinate order for
a new query, or `400` on invalid input for a new parameter). That list is what the tests must cover.

## 2. Check the changed tests

Go through every changed test and test setting against "Signs of a weakened test". To find candidates, grep the
test diff (`git diff "$base" -U0 -- '*Test.java' '*.test.ts' '*.test.tsx' 'frontend/e2e/**' '*.gradle.kts'`). Read
each hit in context before reporting it, and look for its reason in the PR text or the requirement.

## 3. Match behaviour to tests

For each item on the list from step 1, name the test that checks it, or record a gap. A test only counts if it meets
"Tests" in REVIEW.md.

## 4. Prove it where it matters

For the riskiest behaviour, or when you can't tell how strong a test is, plant one plausible bug and run only the
test that should catch it (examples of bugs are in "Tests" in REVIEW.md).

```bash
cd backend && ./gradlew test --tests 'pl.czujka.event.BoundingBoxTest'     # needs Docker for Testcontainers
cd frontend && npx vitest run src/map/eventPopup.test.ts
```

- Only mutate a file with no uncommitted changes. Restore it with `git checkout -- <file>`, then check that
  `git status` is as before.
- A test that still passes with the bug is a confirmed gap.
- If Docker is not running, say so and mark backend findings as unconfirmed. Don't drop them.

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
- **Blocker** `path:line` (confirmed | possible): what was weakened or is missing, with the before and after
  lines quoted. **Failure scenario:** a wrong implementation that the tests would let through.
  **Test to add:** the test that would catch it.
- **Should fix** / **Nit**: …
(or "None", and what you checked)

### Not checked
What you did not look at or could not confirm, and why.
```

Label and write findings as "Findings" in REVIEW.md says. **PASS** means there are no Blocker findings. Never call a behaviour covered unless you found the test.
