---
name: check-tests
description: Audit how well Czujka tests catch regressions in local code or test changes. Use before opening or updating a code or test PR, or when asked to assess coverage.
---

# Check the tests

Report only. Use the trusted target branch's [test criteria](../../../REVIEW.md#tests)
and [finding format](../../../REVIEW.md#findings).

1. Confirm the target branch and revision. From the repository root, inspect
   `git diff origin/main...HEAD` for committed changes, substituting the actual
   target. If the base is unavailable, state that limit. Check pending work with
   `git status --short --untracked-files=all` and `git diff HEAD`. Read relevant new files separately.
   Exclude unrelated work. Never count uncommitted tests as PR coverage.
2. Map changed behaviour to specific tests and assertions. For test-only changes,
   compare protection before and after. Include unchanged tests, fixtures, runner
   settings and CI filters.
3. If important uncertainty remains, try a focused mutation only in a trusted,
   disposable copy of the exact change. First confirm the selected tests run and
   pass. Introduce one behaviour-changing fault and rerun the same tests. Check
   which assertion fails. A build failure, skipped test or equivalent mutation
   is inconclusive. Never edit or restore the user's checkout. If execution is
   unsafe or unavailable, give the static evidence and its limits.
4. Report each behaviour as **covered** (name the assertion), **gap** (give a
   counterexample) or **unknown** (name the missing evidence). State which tests
   ran. Limit any mutation claim to the tests actually run.
