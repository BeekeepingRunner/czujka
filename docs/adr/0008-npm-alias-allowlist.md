# ADR-0008: Allowing reviewed npm aliases in the supply-chain check

- **Status:** Accepted
- **Date:** 2026-12-08

## Context

[ADR-0007](0007-npm-supply-chain-checks.md) made `frontend/scripts/check-supply-chain.mjs` fail on every npm alias.
An alias (`"string-width-cjs": "npm:string-width@^4.2.0"`) installs a package in a folder named after a different
package. A hostile lockfile could use that to hide one package behind another's name. ADR-0007 left adopting
an alias to a later decision that changes the script.

Aliases also appear in ordinary dependency trees, and we do not choose them. `@isaacs/cliui`, which `glob` 10
depends on, aliases `string-width-cjs`, `strip-ansi-cjs` and `wrap-ansi-cjs` to older versions of those packages.
A Dependabot update that pulls one in would fail CI. CLAUDE.md forbids weakening the check to get past it, so there
was no legitimate way forward.

## Decision

The script gets a second allowlist, `ALLOWED_ALIASES`, next to `ALLOWED_INSTALL_SCRIPTS` and built the same way.
Each entry maps a folder name to the package and exact version it installs, with the reason. The list starts empty.

- An alias passes only if its folder, the package it installs and the version all match an entry. A new version of
  the aliased package fails, like a new version of an allowed install-script package.
- For every entry, aliased or not, the tarball URL and the install-script allowlist use the package that is
  actually installed (the lockfile's `name`, otherwise the folder name). So an allowed alias must still be that
  package's own registry tarball, and an alias cannot borrow another package's install-script entry.
- The lockfile's `name` goes into the tarball URL, so it must be a plain package name like the folder.
- Adding or changing an entry is a reviewed decision in a PR of its own. It never comes in the same PR as the
  dependency change that needs it.

## Alternatives considered

- **Allow any alias whose `resolved` is the aliased package's registry tarball:** simpler, and the hash would still
  be checked. But then any lockfile change could quietly put another package in a folder that our code or a
  dependency imports. A person should look at each alias first.
- **Allow aliases by folder name only, without the version:** fewer allowlist PRs, but a hijacked release of the
  aliased package would get through without the extra look that the install-script allowlist gives.

## Consequences

- A dependency update that brings in a new alias, or a new version of an allowed one, fails CI until someone has
  looked at it and added or updated the entry in a separate PR. That PR is merged first, and the update is rebased
  onto it.
- The other lockfile features ADR-0007 does not allow (workspaces, links, git or tarball dependencies, another
  registry) still fail the check.
