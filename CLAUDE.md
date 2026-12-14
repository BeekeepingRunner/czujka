# CLAUDE.md

Guidance for AI coding agents (and humans) working on Czujka. Product context: [docs/VISION.md](docs/VISION.md). Reviewing a PR: [REVIEW.md](REVIEW.md).

## Repository layout

- `backend/` — Spring Boot 4.1, Java 25, Gradle (Kotlin DSL). Package-by-feature under `pl.czujka`:
  - `event/` — `ThreatEvent` domain record, `EventRepository` (JdbcClient + PostGIS SQL), REST controller
  - `ingestion/` — `EventSource` interface, `IngestionScheduler`, one sub-package per source (e.g. `mock/`)
  - `common/` — cross-cutting code (error handling)
- `frontend/` — React 19, Vite 8, TypeScript, MapLibre GL JS 6, TanStack Query
  - `src/api/` — backend types and fetching hooks, `src/map/` — map component and helpers
- `docs/` — vision, roadmap, ADRs (`docs/adr/NNNN-title.md`)
- `compose.yaml` — the full stack: PostGIS, backend, frontend (nginx)

## Commands

| Task | Command |
|---|---|
| Backend build + tests (needs Docker for Testcontainers) | `cd backend && ./gradlew build` |
| Backend dev run with a throwaway PostGIS container | `cd backend && ./gradlew bootTestRun` |
| Frontend dev server (proxies `/api` to :8080) | `cd frontend && npm run dev` |
| Frontend checks | `cd frontend && npm run lint && npm run format:check && npm test && npm run build` |
| Whole stack | `docker compose up --build`, then open http://localhost:8080 |
| Smoke test against the running stack (first time: `npx playwright install chromium`) | `cd frontend && npm run test:e2e` |

## How to add a new data source

1. Create a sub-package `pl.czujka.ingestion.<source>` with a `@Component` class implementing `EventSource`.
2. Map the external data to `ThreatEvent`. `externalId` must be stable so re-fetching updates the event.
3. Make it switchable with `@ConditionalOnBooleanProperty("czujka.sources.<source>.enabled")` and add the
   property to `application.yaml`.
4. Test the mapping with a saved sample response under `src/test/resources/<source>/`. Tests never call real APIs.
5. Update the source table in `docs/VISION.md`.

## Conventions

- Keep code simple and readable. Prefer records, constructor injection and package-private visibility.
- External text is untrusted: never render it as HTML in the frontend.
- Schema changes go through a new Flyway migration (`V<n>__description.sql`). Never edit an applied one.
- Record significant technical decisions as a new ADR. Like an applied migration, an accepted ADR is never
  edited: a later decision that extends, changes or supersedes it is a new ADR that links back to it. Older
  ADRs never link forward.

## Workflow

- One branch and one PR per change (see "Rollback" in REVIEW.md), with Conventional Commits (`feat:`, `fix:`,
  `docs:`, `chore:` …).
- Before opening a PR that changes code or tests, check it in this order. Changes to docs or instruction files only
  skip both steps.
  1. `/code-review medium`, before the first push, and fix what it finds. With no target it reviews the commits
     ahead of the branch's upstream plus uncommitted changes, so after a push it sees only unpushed commits. It
     follows CLAUDE.md and the REVIEW.md on `origin/main`, so a REVIEW.md change in the same PR does not apply yet.
  2. `/verify` ([.claude/skills/verify](.claude/skills/verify/SKILL.md)) on the final state, after the fixes. CI runs
     the build and tests; `/verify` looks for tests that were weakened to pass and behaviour that no test covers.
- The PR description follows `.github/pull_request_template.md`: What, Why, How it was tested (with the `/verify`
  result) and Rollback. `gh pr create --body` skips the template, so write those sections yourself.
- CI must be green before merging.

## Dependencies and supply chain

Every dependency that is added or changed, by hand or by Dependabot, keeps these protections
([ADR-0006](docs/adr/0006-dependency-supply-chain.md)):

- **GitHub Actions** use a full commit SHA with the exact version in a comment:
  `uses: actions/checkout@<40-character sha> # v7.0.1`. Never a tag (`@v7`) or a branch.
- **Docker images** (Dockerfiles and `compose.yaml`) use tag and digest: `node:26-alpine@sha256:<digest>`, where the
  digest is the multi-arch index digest of that tag. Never `latest` and never a tag alone.
- **Gradle** is upgraded with
  `./gradlew wrapper --gradle-version <v> --gradle-distribution-sha256-sum <sha>`, using the SHA-256 Gradle
  publishes (`https://services.gradle.org/distributions/gradle-<v>-bin.zip.sha256`). `distributionSha256Sum` stays.
- **npm** installs with `npm ci` and `ignore-scripts=true` stays in `frontend/.npmrc`. Never work around it
  (`--ignore-scripts=false`, `npm rebuild`). A package that needs an install script, or an npm alias, is a
  decision for the user, made in its own PR. CI enforces this with `frontend/scripts/check-supply-chain.mjs`
  ([ADR-0007](docs/adr/0007-npm-supply-chain-checks.md), [ADR-0008](docs/adr/0008-npm-alias-allowlist.md); run it
  locally with `node scripts/check-supply-chain.mjs`); never weaken that check or extend its allowlists to make a PR
  pass.
- **A new dependency**, chosen by hand: check it is the real package (exact name, publisher, source repository),
  not a look-alike. Prefer a release at least 5 days old, like the Dependabot cooldown, and fewer dependencies
  over more. Commit the lockfile change.
- **A new place with dependencies** (a new Dockerfile, workflow or package directory) gets an entry in
  `.github/dependabot.yml` with `cooldown: default-days: 5`.
