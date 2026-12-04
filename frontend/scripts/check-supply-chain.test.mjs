// Tests for check-supply-chain.mjs. Run with Node's built-in runner: node --test scripts/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkLockfile, checkNpmrc } from './check-supply-chain.mjs'

const pkg = (overrides = {}) => ({
  version: '1.0.0',
  resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz',
  integrity: 'sha512-abc',
  ...overrides,
})

test('.npmrc with only ignore-scripts=true and comments passes', () => {
  assert.deepEqual(checkNpmrc('# comment\n; other comment\n\nignore-scripts=true\r\n'), [])
})

test('.npmrc with ignore-scripts=false or missing fails', () => {
  assert.equal(checkNpmrc('ignore-scripts=false\n').length, 1)
  assert.equal(checkNpmrc('# nothing here\n').length, 1)
})

test('.npmrc with any other setting fails, e.g. a registry override', () => {
  assert.equal(checkNpmrc('ignore-scripts=true\nregistry=https://evil.example/\n').length, 1)
  assert.equal(checkNpmrc('ignore-scripts=true\n@scope:registry=https://evil.example/\n').length, 1)
})

test('lockfile with registry packages and integrity passes', () => {
  const lockfile = { packages: { '': {}, 'node_modules/a': pkg(), 'node_modules/b/node_modules/c': pkg() } }
  assert.deepEqual(checkLockfile(lockfile), [])
})

test('lockfile with a package from elsewhere or without integrity fails', () => {
  const lockfile = {
    packages: {
      'node_modules/a': pkg({ resolved: 'https://evil.example/a-1.0.0.tgz' }),
      'node_modules/b': pkg({ resolved: 'git+ssh://git@github.com/x/b.git' }),
      'node_modules/c': pkg({ integrity: 'sha1-abc' }),
      'node_modules/d': pkg({ resolved: undefined }),
    },
  }
  assert.equal(checkLockfile(lockfile).length, 4)
})

test('install script fails unless the package is on the allowlist, also when nested', () => {
  const lockfile = {
    packages: {
      'node_modules/fsevents': pkg({ hasInstallScript: true }),
      'node_modules/x/node_modules/evil': pkg({ hasInstallScript: true }),
    },
  }
  const problems = checkLockfile(lockfile, new Map([['fsevents', 'test']]))
  assert.equal(problems.length, 1)
  assert.match(problems[0], /^evil@1\.0\.0: declares an install script/)
})

test('bundled packages are skipped and a lockfile without packages fails', () => {
  assert.deepEqual(checkLockfile({ packages: { 'node_modules/a/node_modules/b': { inBundle: true } } }), [])
  assert.equal(checkLockfile({ lockfileVersion: 1 }).length, 1)
})
