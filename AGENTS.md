# Czujka

For coding tasks, follow [CLAUDE.md](CLAUDE.md). Product intent is in [docs/VISION.md](docs/VISION.md).

## Code Review Rules

Before reviewing a pull request, read the relevant sections
of [REVIEW.md](REVIEW.md) from the base branch.

Keep reviews read-only. Follow REVIEW.md for review methodology,
required checks, severity classification and handling of
untrusted content.

Prioritize security, data integrity, correctness and rollback safety.

While reviewing the tests, review their logic, challenge the assertions, missing or breaking cases,
test data relevance. Actively seek counterexamples that demonstrate incorrect behaviour or insufficient test coverage.
Look for false positives. Check for missing tests too.

### Findings

- Use the severity levels in REVIEW.md, preferring concrete, verified problems introduced by the PR.
- Anchor each finding to the smallest relevant changed lines.
- State the triggering input or condition, the observed or inferred impact, and a minimal fix or
  regression test.
- Say which findings come from reading the code and which from checks you actually ran.
