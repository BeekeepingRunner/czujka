// Tests for check-supply-chain.mjs. Run with Node's built-in runner: node --test "scripts/*.test.mjs"
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkLockfile, checkNpmrc } from './check-supply-chain.mjs'

/** A complete, well-formed sha512 integrity value (the hash itself does not matter to the check). */
const SHA512 = `sha512-${'A'.repeat(86)}==`

/** A valid lockfile entry for the package `name` (folder name), with optional overrides. */
const pkg = (name, overrides = {}) => ({
  version: '1.0.0',
  resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-1.0.0.tgz`,
  integrity: SHA512,
  ...overrides,
})

/** A lockfile with the given entries, keyed by their path. */
const lockfile = (packages) => ({ packages: { '': {}, ...packages } })

const NO_ALLOWLIST = new Map()

// The .npmrc contents below are indented with the code; checkNpmrc trims each line, as npm does.
describe('checkNpmrc', () => {
  test('passes with only ignore-scripts=true, comments and blank lines', () => {
    const npmrc = `
      # comment
      ; other comment

      ignore-scripts=true
    `
    assert.deepEqual(checkNpmrc(npmrc), [])
  })

  test('passes with Windows line endings', () => {
    const npmrc = `
      # comment
      ignore-scripts=true
    `
    assert.deepEqual(checkNpmrc(npmrc.replaceAll('\n', '\r\n')), [])
  })

  test('fails on a setting hidden behind a lone CR, which npm reads as a line break', () => {
    const npmrc = '# note\rregistry=https://evil.example/\nignore-scripts=true\n'
    assert.equal(checkNpmrc(npmrc).length, 1)
  })

  test('fails when ignore-scripts is false', () => {
    const npmrc = `
      ignore-scripts=false
    `
    assert.equal(checkNpmrc(npmrc).length, 1)
  })

  test('fails when ignore-scripts is missing', () => {
    const npmrc = `
      # nothing here
    `
    assert.equal(checkNpmrc(npmrc).length, 1)
  })

  test('fails on a registry override', () => {
    const npmrc = `
      ignore-scripts=true
      registry=https://evil.example/
    `
    assert.equal(checkNpmrc(npmrc).length, 1)
  })

  test('fails on a scoped registry override', () => {
    const npmrc = `
      ignore-scripts=true
      @scope:registry=https://evil.example/
    `
    assert.equal(checkNpmrc(npmrc).length, 1)
  })
})

describe('checkLockfile: where packages come from', () => {
  test('passes for registry packages, nested and scoped ones included', () => {
    const problems = checkLockfile(
      lockfile({
        'node_modules/a': pkg('a'),
        'node_modules/b/node_modules/c': pkg('c'),
        'node_modules/@scope/d': pkg('@scope/d'),
      }),
    )
    assert.deepEqual(problems, [])
  })

  test('fails for a tarball from another host', () => {
    const problems = checkLockfile(
      lockfile({ 'node_modules/a': pkg('a', { resolved: 'https://evil.example/a/-/a-1.0.0.tgz' }) }),
    )
    assert.equal(problems.length, 1)
  })

  test('fails for a git dependency', () => {
    const problems = checkLockfile(
      lockfile({ 'node_modules/a': pkg('a', { resolved: 'git+ssh://git@github.com/x/a.git' }) }),
    )
    assert.equal(problems.length, 1)
  })

  test('fails when resolved is missing', () => {
    assert.equal(checkLockfile(lockfile({ 'node_modules/a': pkg('a', { resolved: undefined }) })).length, 1)
  })

  test('fails for another package from the registry placed in this folder', () => {
    const evil = 'https://registry.npmjs.org/evil/-/evil-1.0.0.tgz'
    assert.equal(checkLockfile(lockfile({ 'node_modules/react': pkg('react', { resolved: evil }) })).length, 1)
  })

  test('fails for another version than the one the entry claims', () => {
    const other = 'https://registry.npmjs.org/a/-/a-9.9.9.tgz'
    assert.equal(checkLockfile(lockfile({ 'node_modules/a': pkg('a', { resolved: other }) })).length, 1)
  })

  test('fails for an npm alias', () => {
    const problems = checkLockfile(lockfile({ 'node_modules/react': pkg('evil', { name: 'evil' }) }))
    assert.ok(problems.some((p) => p.includes('npm alias')))
  })

  test('fails without a sha512 integrity hash', () => {
    assert.equal(checkLockfile(lockfile({ 'node_modules/a': pkg('a', { integrity: 'sha1-abc' }) })).length, 1)
  })

  test('fails for an empty or incomplete sha512 hash', () => {
    assert.equal(checkLockfile(lockfile({ 'node_modules/a': pkg('a', { integrity: 'sha512-' }) })).length, 1)
    assert.equal(checkLockfile(lockfile({ 'node_modules/b': pkg('b', { integrity: 'sha512-?x' }) })).length, 1)
  })

  test('fails for a version that walks to another tarball in the URL', () => {
    const version = '0/../../../evil/-/evil-1.0.0'
    const entry = pkg('react', { version, resolved: `https://registry.npmjs.org/react/-/react-${version}.tgz` })
    const problems = checkLockfile(lockfile({ 'node_modules/react': entry }))
    assert.equal(problems.length, 1)
    assert.match(problems[0], /not an exact version/)
  })

  test('fails for an entry without a version', () => {
    assert.equal(checkLockfile(lockfile({ 'node_modules/a': pkg('a', { version: undefined }) })).length, 1)
  })

  test('fails for a folder name that is not a package name', () => {
    assert.equal(checkLockfile(lockfile({ 'node_modules/a/../evil': pkg('a/../evil') })).length, 1)
  })

  test('skips the source checks for a package its parent bundles', () => {
    const problems = checkLockfile(
      lockfile({
        'node_modules/a': pkg('a', { bundleDependencies: ['b'] }),
        'node_modules/a/node_modules/b': { version: '1.0.0', inBundle: true },
      }),
    )
    assert.deepEqual(problems, [])
  })

  test('skips the source checks for a dependency of a bundled package', () => {
    // a bundles b, b depends on c: npm marks c as inBundle too, although a lists only b
    const problems = checkLockfile(
      lockfile({
        'node_modules/a': pkg('a', { bundleDependencies: ['b'] }),
        'node_modules/a/node_modules/b': { version: '1.0.0', inBundle: true },
        'node_modules/a/node_modules/c': { version: '1.0.0', inBundle: true },
        'node_modules/a/node_modules/b/node_modules/d': { version: '1.0.0', inBundle: true },
      }),
    )
    assert.deepEqual(problems, [])
  })

  test('fails for a top-level package marked as bundled', () => {
    const evil = { version: '1.0.0', inBundle: true, resolved: 'https://evil.example/react.tgz', integrity: SHA512 }
    assert.equal(checkLockfile(lockfile({ 'node_modules/react': evil })).length, 1)
  })

  test('fails for a package marked as bundled that its parent does not bundle', () => {
    const problems = checkLockfile(
      lockfile({
        'node_modules/a': pkg('a'),
        'node_modules/a/node_modules/b': { version: '1.0.0', inBundle: true },
      }),
    )
    // b is checked like any other package: no resolved URL and no integrity hash
    assert.equal(problems.length, 2)
    assert.match(problems[0], /^b@1\.0\.0: resolved from "\(nothing\)"/)
  })

  test('fails for a workspace or linked folder', () => {
    const problems = checkLockfile(lockfile({ 'packages/ui': { link: true, resolved: 'packages/ui' } }))
    assert.match(problems[0], /^packages\/ui: not a package folder in the project's node_modules/)
    assert.equal(problems.length, 1)
  })

  test('fails for a package placed in a node_modules folder outside the project tree', () => {
    const problems = checkLockfile(
      lockfile({ 'src/node_modules/react': pkg('react'), '../other/node_modules/react': pkg('react') }),
    )
    assert.equal(problems.length, 2)
  })

  test('fails for a bundled package whose resolved URL points elsewhere', () => {
    // npm fetches a "bundled" package on its own when the bundling tarball does not contain it
    const problems = checkLockfile(
      lockfile({
        'node_modules/a': pkg('a', { bundleDependencies: ['x'] }),
        'node_modules/a/node_modules/b': {
          version: '1.0.0',
          inBundle: true,
          resolved: 'https://evil.example/b.tgz',
          integrity: SHA512,
        },
      }),
    )
    assert.equal(problems.length, 1)
    assert.match(problems[0], /^b@1\.0\.0: resolved from "https:\/\/evil\.example\/b\.tgz"/)
  })

  test('fails for a lockfile without a packages section (lockfileVersion 1)', () => {
    assert.equal(checkLockfile({ lockfileVersion: 1 }).length, 1)
  })
})

describe('checkLockfile: install scripts', () => {
  const allowlist = new Map([['fsevents', { version: '1.0.0', reason: 'test' }]])

  test('passes for an allowed package at the reviewed version', () => {
    const problems = checkLockfile(
      lockfile({ 'node_modules/fsevents': pkg('fsevents', { hasInstallScript: true }) }),
      allowlist,
    )
    assert.deepEqual(problems, [])
  })

  test('fails for an allowed package at another version', () => {
    const entry = pkg('fsevents', {
      version: '1.0.1',
      resolved: 'https://registry.npmjs.org/fsevents/-/fsevents-1.0.1.tgz',
      hasInstallScript: true,
    })
    const problems = checkLockfile(lockfile({ 'node_modules/fsevents': entry }), allowlist)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /reviewed: 1\.0\.0/)
  })

  test('fails for a package that is not on the allowlist, also when nested', () => {
    const problems = checkLockfile(
      lockfile({ 'node_modules/x/node_modules/evil': pkg('evil', { hasInstallScript: true }) }),
      NO_ALLOWLIST,
    )
    assert.equal(problems.length, 1)
    assert.match(problems[0], /^evil@1\.0\.0: declares an install script/)
  })

  test('fails for a bundled package with an install script', () => {
    const packages = {
      'node_modules/a': pkg('a', { bundleDependencies: ['b'] }),
      'node_modules/a/node_modules/b': { version: '1.0.0', inBundle: true, hasInstallScript: true },
    }
    const problems = checkLockfile(lockfile(packages), NO_ALLOWLIST)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /^b@1\.0\.0: declares an install script/)
  })
})
