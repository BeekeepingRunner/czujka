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

## Conventions

- Organise the Spring Boot backend by feature under `pl.czujka`. Prefer records,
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

## How to add a new data source

Implement `EventSource` as a component in `pl.czujka.ingestion.<source>`.
Map to `ThreatEvent`. Gate it with `@ConditionalOnBooleanProperty` and
`czujka.sources.<source>.enabled` in `application.yaml`. Update the catalogue in
[VISION](docs/VISION.md) and cite reuse terms in the PR. Test against saved samples
in `src/test/resources/<source>/`. Never call live APIs in tests.

## Dependencies and supply chain

Follow [ADR-0006](docs/adr/0006-dependency-supply-chain.md) for manual and automated updates.

- Pin actions to full commit SHAs with matching version comments and images to
  versioned tags with multi-arch index digests.
- **Gradle** is upgraded with
  `./gradlew wrapper --gradle-version <v> --gradle-distribution-sha256-sum <sha>`, using the SHA-256 Gradle
  publishes (`https://services.gradle.org/distributions/gradle-<v>-bin.zip.sha256`). `distributionSha256Sum` stays.
- **npm** installs with `npm ci` and `ignore-scripts=true` stays in `frontend/.npmrc`. Never work around it
  or weaken checks. Changes to [install-script](docs/adr/0007-npm-supply-chain-checks.md)
  or [alias](docs/adr/0008-npm-alias-allowlist.md) allowlists need user approval in a
  separate PR before the dependency update.
- Verify new packages by name, publisher and repository. Prefer fewer dependencies
  and releases past the [Dependabot](.github/dependabot.yml) cooldown, except for
  security fixes. Cover new dependency locations with the same cooldown. Commit lockfile changes.
