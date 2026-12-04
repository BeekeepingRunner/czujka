// Tests for check-supply-chain.mjs. Run with Node's built-in runner: node --test "scripts/*.test.mjs"
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkLockfile, checkNpmrc } from './check-supply-chain.mjs'

/** A valid lockfile entry for the package `name` (folder name), with optional overrides. */
const pkg = (name, overrides = {}) => ({
  version: '1.0.0',
  resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-1.0.0.tgz`,
  integrity: 'sha512-abc',
  ...overrides,
})

/** A lockfile with the given entries, keyed by their path. */
const lockfile = (packages) => ({ packages: { '': {}, ...packages } })

const NO_ALLOWLIST = new Map()

describe('checkNpmrc', () => {
  test('passes with only ignore-scripts=true, comments and blank lines', () => {
    assert.deepEqual(checkNpmrc('# comment\n; other comment\n\nignore-scripts=true\r\n'), [])
  })

  test('fails when ignore-scripts is false', () => {
    assert.equal(checkNpmrc('ignore-scripts=false\n').length, 1)
  })

  test('fails when ignore-scripts is missing', () => {
    assert.equal(checkNpmrc('# nothing here\n').length, 1)
  })

  test('fails on a registry override', () => {
    assert.equal(checkNpmrc('ignore-scripts=true\nregistry=https://evil.example/\n').length, 1)
  })

  test('fails on a scoped registry override', () => {
    assert.equal(checkNpmrc('ignore-scripts=true\n@scope:registry=https://evil.example/\n').length, 1)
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

  test('skips the source checks for bundled packages', () => {
    assert.deepEqual(
      checkLockfile(lockfile({ 'node_modules/a/node_modules/b': { version: '1.0.0', inBundle: true } })),
      [],
    )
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
    const bundled = { version: '1.0.0', inBundle: true, hasInstallScript: true }
    assert.equal(checkLockfile(lockfile({ 'node_modules/a/node_modules/b': bundled }), NO_ALLOWLIST).length, 1)
  })
})
