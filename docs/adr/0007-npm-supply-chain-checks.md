# ADR-0007: Checking the npm supply chain in CI

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

[ADR-0006](0006-dependency-supply-chain.md) protects the build against tampered dependencies: a Dependabot
cooldown, pinned actions and images, the Gradle checksum, and `ignore-scripts=true` in `frontend/.npmrc` so npm
install scripts never run. It left open what happens to malicious package code that runs at **build** time
(issue #62). A hijacked npm release still runs whenever it is used: in `npm run build` / `test` / `lint`, the dev
server, the Playwright tests and the shipped bundle.

Two more gaps remained. Any PR can edit `.npmrc` and `package-lock.json`. A changed `.npmrc` can turn install
scripts back on or point installs at another registry. A changed lockfile can name a different tarball for a
package and carry that tarball's own hash, which `npm ci` then accepts, since the `integrity` hash only proves
we get the file the lockfile names.

## Decision

CI checks the npm supply chain before and after `npm ci`:

- **`frontend/scripts/check-supply-chain.mjs`** runs with plain Node before every `npm ci` in CI (the
  `frontend` and `docker` jobs), so no package code runs while checking. It is strict: anything it does not
  recognise fails, and a person decides. It fails when:
  - `.npmrc` sets anything except `ignore-scripts=true`, read the way npm's own parser reads it (any CR or LF
    ends a line);
  - an `npm-shrinkwrap.json` exists, which `npm ci` would use instead of `package-lock.json`;
  - a lockfile entry is not at `node_modules/<name>(/node_modules/<name>)*` with a valid package name and an
    exact semver version, so no workspace, link, or package placed elsewhere (e.g. `src/node_modules`);
  - an entry is not the npm registry tarball of its own name and version
    (`https://registry.npmjs.org/<name>/-/<name>-<version>.tgz`) with a complete sha512 hash, or is an npm alias
    that installs another package under this name. Bundled packages may leave `resolved` and `integrity` out,
    as npm writes them, but only under a package that declares `bundleDependencies`. Whatever they do write is
    checked, because npm fetches a "bundled" package on its own when the bundling tarball lacks it;
  - a package declares an install script and that package and version are not on a short allowlist (today
    `fsevents` 2.3.3, Vite's macOS-only file watcher). The script would not run, but a package that starts
    shipping one is a classic sign of a hijacked release (ADR-0006, case 3), so a person looks first.
- **`npm audit signatures`** after `npm ci` (`frontend` and `docker` jobs): every installed package carries a
  valid npm registry signature. The `npm ci` inside the frontend image build uses the same lockfile.
- **`actions/dependency-review-action`** on pull requests: fails a PR that adds a runtime or build-time
  dependency with a known vulnerability advisory. Its documentation does not say whether GitHub's malware
  advisories are included, so it is not counted as a defence against hijacked releases.

Not covered, and left to review (REVIEW.md): npm flags and `NPM_CONFIG_*` variables in `ci.yml` or the frontend
Dockerfile, and changes to the checks themselves. A PR that edits `ci.yml` could remove a check step as easily
as add an override, so a reviewer has to look at those files either way.

Still open: running the frontend tools on developer machines in a container that sees only `frontend/`, so a
malicious package cannot read local credentials (issue #68).

## Alternatives considered

- **A behaviour scanner such as Socket:** the only kind of tool that inspects new releases themselves, but an
  external service with access to the repository. The cooldown (ADR-0006) already keeps most hijacked releases
  out.
- **Blocking network traffic in CI (`step-security/harden-runner`):** the jobs that run npm hold no secrets worth
  stealing, and it would be one more third-party action to trust.
- **A third-party audit tool for the install-script and `.npmrc` checks** (one was suggested in a comment on
  #62): about 150 lines of our own code with no dependencies do the same, without adding a package we would have
  to trust.
- **Relying on review alone:** a lockfile diff of a Dependabot PR is long, and a swapped `resolved` URL or a new
  `hasInstallScript` is easy to miss in it.

## Consequences

- An update where a package starts declaring an install script, or a new version of an allowed one such as
  `fsevents`, fails CI until someone has looked at it and updated the allowlist in `check-supply-chain.mjs`, with
  the reason, in a PR of its own.
- A legitimate lockfile feature we do not use today (workspaces, git or tarball dependencies, aliases, another
  registry) fails the check. Adopting one is a decision that changes the script.
- The script needs Node 24.2 or later and fails loudly on older versions instead of silently checking nothing.
