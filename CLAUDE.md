# Working on Czujka

For review-only tasks, use [REVIEW.md](REVIEW.md) from the PR base and stop after
reporting. The workflow below is for authors.

## Workflow

Use Conventional Commits and one branch and PR per independently reversible change.
Keep feature work, unrelated refactors and dependency upgrades separate.

1. Start with the requested behaviour and acceptance criteria. Consult the
   [vision](docs/VISION.md) and [roadmap](docs/ROADMAP.md) when scope is unclear.
   Read the [checks](REVIEW.md#what-to-check) relevant to the change.
2. Add or update [tests](REVIEW.md#tests) for changed behaviour. Run affected
   checks and verify UI changes in a browser.
3. Before the first push, refresh the target branch and review the full diff.
   In Claude Code, use `/code-review medium origin/main...HEAD` for committed
   work, substituting the actual target. Inspect pending changes separately.
   If the command is unavailable or uses a different branch's rules, apply
   the target's review guide directly.
4. Evaluate findings before editing. Fix confirmed issues, rerun affected checks
   and review subsequent changes. Before opening or updating a code or test PR,
   audit the final tests with [/check-tests](.claude/skills/check-tests/SKILL.md)
   or follow its procedure manually.

For prose-only changes, including agent guidance, replace steps 2–4 with a
check of affected links, commands and cross-references.

Use the [PR template](.github/pull_request_template.md). Include test evidence,
limits and rollback. Require passing applicable [CI](.github/workflows/ci.yml)
jobs before merge. Distinguish intentional skips from checks that could not run.

## Maintaining project guidance

When a change makes documentation or agent instructions inaccurate, update the
affected guidance or identify the mismatch in the PR. Keep instructions focused
on durable decisions, required behaviour and operational constraints.
Avoid turning incidental implementation details into conventions. Never weaken
a requirement just to accommodate the implementation.

## Conventions

- Organise the Spring Boot backend by feature. Prefer records,
  constructor injection and package-private visibility. Match nearby React and TypeScript code.
- Use a new Flyway `V<n>__description.sql` for every schema change. Never edit applied migrations.
- Record significant decisions, including new services, modules or frameworks, in a new
  [ADR](docs/adr/). Link back to previous decisions and leave accepted ADRs unchanged.

## Commands

Use the toolchain versions in [CI](.github/workflows/ci.yml). Run commands in the indicated directory.

| Directory | Task | Command |
| --- | --- | --- |
| `backend/` | Build and test with Docker for Testcontainers | `./gradlew build` |
| `backend/` | Develop against disposable PostGIS | `./gradlew bootTestRun` |
| `frontend/` | Check and install dependencies | `node scripts/check-supply-chain.mjs && npm ci && npm audit signatures` |
| `frontend/` | Develop | `npm run dev` |
| `frontend/` | Check | `npm run lint && npm run format:check && npm test && npm run build` |
| `frontend/` | Test dependency checks | `node --test "scripts/*.test.mjs"` |
| Root | Run the stack | `docker compose up --build` |
| `frontend/` | Smoke-test the running stack | `npm run test:e2e` (first install Chromium with `npx playwright install chromium`) |

## Dependencies and supply chain

Follow [ADR-0006](docs/adr/0006-dependency-supply-chain.md) for manual and automated updates.

- Pin actions to full commit SHAs with matching version comments and images to
  versioned tags with multi-arch index digests.
- **Gradle** is upgraded with
  `./gradlew wrapper --gradle-version <v> --gradle-distribution-sha256-sum <sha>`, using the SHA-256 Gradle
  publishes (`https://services.gradle.org/distributions/gradle-<v>-bin.zip.sha256`). `distributionSha256Sum` stays.
- **Gradle dependencies** are verified against their publishers' PGP keys (`backend/gradle/verification-metadata.xml`
  and `verification-keyring.keys`, [ADR-0009](docs/adr/0009-gradle-dependency-verification.md)). When a bump fails
  with "Dependency verification failed", read why:
  - **A checksum changed for a version already listed, or a signature does not match:** stop. The file may have been
    tampered with. Tell the user and never regenerate to get past it.
  - **A new key, a new unsigned artifact, or a new plugin version** (the plugin marker POMs are unsigned): in
    `backend/`, run `./gradlew --write-verification-metadata pgp,sha256 --export-keys build bootJar`. Check a new
    key's identity on keyserver.ubuntu.com and, where the publisher documents it, its fingerprint. Widen any
    version-pinned `trusted-key` the run adds to its group, delete the generated `verification-keyring.gpg`, and
    commit both files on the same branch with the reason in the PR.
  - Never add `ignored-keys` or `trusted-artifacts` entries to make a PR pass.
- **npm** installs with `npm ci` and `ignore-scripts=true` stays in `frontend/.npmrc`. Never work around it
  or weaken checks. Changes to [install-script](docs/adr/0007-npm-supply-chain-checks.md)
  or [alias](docs/adr/0008-npm-alias-allowlist.md) allowlists need user approval in a
  separate PR before the dependency update.
- Verify new packages by name, publisher and repository. Prefer fewer dependencies
  and releases past the [Dependabot](.github/dependabot.yml) cooldown, except for
  security fixes. Cover new dependency locations with the same cooldown. Commit lockfile changes.
