// Tests for check-supply-chain.mjs. Run with Node's built-in runner: node --test "scripts/*.test.mjs"
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkLockfile, checkNpmrc } from './check-supply-chain.mjs'

/**
 * A complete, well-formed sha512 integrity value (the hash itself does not matter to the check). Taken from a real
 * lockfile, so it contains "+" and "/" like real base64 does.
 */
const SHA512 = 'sha512-LzOn3h9rG/0vhLdXrV4yJ4QFA9eEoqCl+Yx+kGJd7aB9w6nfNgVHKSYwLPZUHrz4ZGa+t+kXjV9itvcHDLQouA=='

/** A valid lockfile entry for the package `name` (folder name), with optional overrides. */
const pkg = (name, overrides = {}) => {
  const version = overrides.version ?? '1.0.0'
  return {
    version,
    resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`,
    integrity: SHA512,
    ...overrides,
  }
}

/**
 * Entries copied unchanged from our package-lock.json. pkg() builds its URL with the same formula as the check, so
 * only these show that the check agrees with what npm writes: scoped, nested, prerelease, dotted, optional.
 */
const REAL_ENTRIES = {
  'node_modules/@babel/code-frame': {
    version: '7.29.7',
    resolved: 'https://registry.npmjs.org/@babel/code-frame/-/code-frame-7.29.7.tgz',
    integrity: 'sha512-Aup7aUOfpbAUg2ROOJN6Iw5f9DMBlzu0mIkm/malLQFN/YQgO48wCj0Kxa3sEHJvPVFg7siR+qRInwXd2qhQKw==',
    dev: true,
  },
  'node_modules/@testing-library/jest-dom/node_modules/dom-accessibility-api': {
    version: '0.6.3',
    resolved: 'https://registry.npmjs.org/dom-accessibility-api/-/dom-accessibility-api-0.6.3.tgz',
    integrity: 'sha512-7ZgogeTnjuHbo+ct10G9Ffp0mif17idi0IyWNVA/wcwcm7NPOD/WEHVP3n7n3MhXqxoIYm8d6MuZohYWIZ4T3w==',
    dev: true,
  },
  'node_modules/@emnapi/core': {
    version: '2.0.0-beta.2',
    resolved: 'https://registry.npmjs.org/@emnapi/core/-/core-2.0.0-beta.2.tgz',
    integrity: 'sha512-MzCVoWtcg4Pm2B3je5mMvYMvj3MmBKw+fU7vbsJc9/iT8ip6/eYIHo/Dsm/mr+wsHB6SEyJDuxB09Yy6r/8+4A==',
    dev: true,
    optional: true,
  },
  'node_modules/css.escape': {
    version: '1.5.1',
    resolved: 'https://registry.npmjs.org/css.escape/-/css.escape-1.5.1.tgz',
    integrity: 'sha512-YUifsXXuknHlUsmlgyY0PKzgPOr7/FjCePfHNt0jxm83wHZi44VDMQ7/fGNkjY3/jV1MC+1CmZbaHzugyeRtpg==',
    dev: true,
  },
  'node_modules/@oxlint/binding-linux-x64-gnu': {
    version: '1.94.0',
    resolved: 'https://registry.npmjs.org/@oxlint/binding-linux-x64-gnu/-/binding-linux-x64-gnu-1.94.0.tgz',
    integrity: 'sha512-iUfCFJN8ZIresSnpTfiIkhF3s8X+XA4I9KJ249QwR2QYTMwh0+pla1pj1xaFi+HtR9McjM4Jaemf70HzX7ilOQ==',
    dev: true,
    optional: true,
  },
}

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

  test('passes with spaces around "=" and with the bare key, which npm reads as true', () => {
    assert.deepEqual(checkNpmrc('ignore-scripts = true\n'), [])
    assert.deepEqual(checkNpmrc('ignore-scripts\n'), [])
  })

  test('fails when a later line turns ignore-scripts off again, as npm uses the last value', () => {
    const problems = checkNpmrc('ignore-scripts=true\nignore-scripts=false\n')
    assert.equal(problems.length, 1)
    assert.match(problems[0], /"ignore-scripts" must be true/)
  })

  test('fails on any other setting, not only registry ones', () => {
    // An allowlist, not a blocklist: each of these changes what npm runs or trusts
    for (const line of ['node-options=--require=./evil.cjs', 'strict-ssl=false', 'script-shell=./evil.sh']) {
      const problems = checkNpmrc(`ignore-scripts=true\n${line}\n`)
      assert.equal(problems.length, 1, line)
      assert.match(problems[0], /unexpected setting/, line)
    }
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
        'node_modules/b/node_modules/@scope/e': pkg('@scope/e'),
        // Old packages may have upper case names
        'node_modules/JSONStream': pkg('JSONStream', { version: '1.3.5' }),
      }),
    )
    assert.deepEqual(problems, [])
  })

  test('passes for entries as npm writes them', () => {
    assert.deepEqual(checkLockfile(lockfile(REAL_ENTRIES)), [])
  })

  test('checks dev, optional and peer packages like any other', () => {
    for (const flag of ['dev', 'optional', 'devOptional', 'peer']) {
      const entry = pkg('a', { [flag]: true, resolved: 'https://evil.example/a/-/a-1.0.0.tgz' })
      assert.equal(checkLockfile(lockfile({ 'node_modules/a': entry })).length, 1, flag)
    }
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

  test('fails for an npm alias that is not on the allowlist', () => {
    const problems = checkLockfile(lockfile({ 'node_modules/react': pkg('evil', { name: 'evil' }) }), NO_ALLOWLIST)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /^react@1\.0\.0: installs the package "evil" under another name \(npm alias\)/)
  })

  test('fails without a sha512 integrity hash', () => {
    assert.equal(checkLockfile(lockfile({ 'node_modules/a': pkg('a', { integrity: 'sha1-abc' }) })).length, 1)
  })

  test('fails for an empty or incomplete sha512 hash', () => {
    assert.equal(checkLockfile(lockfile({ 'node_modules/a': pkg('a', { integrity: 'sha512-' }) })).length, 1)
    assert.equal(checkLockfile(lockfile({ 'node_modules/b': pkg('b', { integrity: 'sha512-?x' }) })).length, 1)
  })

  test('fails for anything before or after the sha512 hash', () => {
    for (const integrity of [`${SHA512} sha1-abc`, `sha1-abc ${SHA512}`, `${SHA512}x`]) {
      assert.equal(checkLockfile(lockfile({ 'node_modules/a': pkg('a', { integrity }) })).length, 1, integrity)
    }
  })

  test('fails for a version that walks to another tarball in the URL', () => {
    // The second one starts as a valid version, so only the end of the pattern stops it
    for (const version of ['0/../../../evil/-/evil-1.0.0', '1.0.0/../../../evil/-/evil-1.0.0']) {
      const problems = checkLockfile(lockfile({ 'node_modules/react': pkg('react', { version }) }))
      assert.equal(problems.length, 1, version)
      assert.match(problems[0], /not an exact version/)
    }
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

  test('skips the source checks under a nested or scoped package that bundles', () => {
    const problems = checkLockfile(
      lockfile({
        'node_modules/x': pkg('x'),
        'node_modules/x/node_modules/a': pkg('a', { bundleDependencies: ['b'] }),
        'node_modules/x/node_modules/a/node_modules/b': { version: '1.0.0', inBundle: true },
        'node_modules/@s/c': pkg('@s/c', { bundleDependencies: true }),
        'node_modules/@s/c/node_modules/d': { version: '1.0.0', inBundle: true },
      }),
    )
    assert.deepEqual(problems, [])
  })

  test('fails for a top-level package marked as bundled', () => {
    // No resolved and no integrity: only the bundling check can catch it
    const problems = checkLockfile(lockfile({ 'node_modules/react': { version: '1.0.0', inBundle: true } }))
    assert.equal(problems.length, 2)
  })

  test('fails for a bundled package when the nearest package above it bundles nothing', () => {
    // x bundles, but a sits between them and is not bundled itself, so a would have to bundle b
    const problems = checkLockfile(
      lockfile({
        'node_modules/x': pkg('x', { bundleDependencies: ['y'] }),
        'node_modules/x/node_modules/a': pkg('a'),
        'node_modules/x/node_modules/a/node_modules/b': { version: '1.0.0', inBundle: true },
      }),
    )
    assert.equal(problems.length, 2)
    assert.match(problems[0], /^b@1\.0\.0: resolved from "\(nothing\)"/)
  })

  test('fails for a bundled package whose parent bundles an empty list or has no entry', () => {
    const empty = {
      'node_modules/a': pkg('a', { bundleDependencies: [] }),
      'node_modules/a/node_modules/b': { version: '1.0.0', inBundle: true },
    }
    assert.equal(checkLockfile(lockfile(empty)).length, 2)
    const orphan = { 'node_modules/a/node_modules/b': { version: '1.0.0', inBundle: true } }
    assert.equal(checkLockfile(lockfile(orphan)).length, 2)
  })

  test('fails for a bundled package whose inBundle is not the boolean true', () => {
    const problems = checkLockfile(
      lockfile({
        'node_modules/a': pkg('a', { bundleDependencies: ['b'] }),
        'node_modules/a/node_modules/b': { version: '1.0.0', inBundle: 'true' },
      }),
    )
    assert.equal(problems.length, 2)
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

  test('fails for a link inside node_modules, also with a registry URL and hash', () => {
    // npm writes a workspace as this pair: the folder in packages/ and a link to it in node_modules
    for (const entry of [{ link: true, resolved: 'packages/ui' }, pkg('ui', { link: true })]) {
      const problems = checkLockfile(lockfile({ 'node_modules/ui': entry }))
      assert.equal(problems.length, 1)
      assert.match(problems[0], /^node_modules\/ui: not a package folder/)
    }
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

describe('checkLockfile: npm aliases', () => {
  // As npm writes it for @isaacs/cliui (a dependency of glob), "string-width-cjs": "npm:string-width@^4.2.0";
  // resolved and integrity are those the registry publishes for string-width 4.2.3
  const alias = {
    name: 'string-width',
    version: '4.2.3',
    resolved: 'https://registry.npmjs.org/string-width/-/string-width-4.2.3.tgz',
    integrity: 'sha512-wKyQRQpjJ0sIp62ErSZdGsjMJWsap5oRNihHhu6G7JVO/9jIB6UyevL+tXuOqrng8j/cxKTWyWUwvSTriiZz/g==',
  }
  const aliases = new Map([['string-width-cjs', { name: 'string-width', version: '4.2.3', reason: 'test' }]])
  const check = (entry, path = 'node_modules/string-width-cjs') =>
    checkLockfile(lockfile({ [path]: entry }), NO_ALLOWLIST, aliases)

  test('passes for an allowed alias, also when nested', () => {
    assert.deepEqual(check(alias), [])
    assert.deepEqual(check(alias, 'node_modules/@isaacs/cliui/node_modules/string-width-cjs'), [])
  })

  test('fails for an allowed alias at another version', () => {
    // 4.2.3-1 starts like the reviewed version: the versions must be equal, not one a prefix of the other
    for (const version of ['4.2.4', '4.2.3-1']) {
      const resolved = `https://registry.npmjs.org/string-width/-/string-width-${version}.tgz`
      const problems = check({ ...alias, version, resolved })
      assert.equal(problems.length, 1, version)
      assert.match(problems[0], /reviewed: string-width@4\.2\.3/)
    }
  })

  test('fails for an allowed folder name that installs another package', () => {
    const entry = { ...alias, name: 'evil', resolved: 'https://registry.npmjs.org/evil/-/evil-4.2.3.tgz' }
    const problems = check(entry)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /npm alias/)
  })

  test('fails for an allowed alias resolved from another tarball than the aliased package', () => {
    for (const resolved of [
      'https://registry.npmjs.org/string-width-cjs/-/string-width-cjs-4.2.3.tgz',
      'https://evil.example/string-width/-/string-width-4.2.3.tgz',
    ]) {
      const problems = check({ ...alias, resolved })
      assert.equal(problems.length, 1, resolved)
      assert.match(problems[0], /resolved from/)
    }
  })

  test('fails for an alias whose package name is not a package name', () => {
    // The name goes into the tarball URL, so it must not walk to another path there
    for (const name of ['../evil', 'a/../../evil', '', 42]) {
      const problems = check({ ...alias, name })
      assert.equal(problems.length, 1, String(name))
      assert.match(problems[0], /not a package name/)
    }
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

  test('passes for an allowed package nested in another one', () => {
    const entry = pkg('fsevents', { hasInstallScript: true })
    assert.deepEqual(checkLockfile(lockfile({ 'node_modules/x/node_modules/fsevents': entry }), allowlist), [])
  })

  test('fails for an allowed package at another version', () => {
    // 1.0.0-1 starts like the reviewed version: the versions must be equal, not one a prefix of the other
    for (const version of ['1.0.1', '1.0.0-1']) {
      const entry = pkg('fsevents', { version, hasInstallScript: true })
      const problems = checkLockfile(lockfile({ 'node_modules/fsevents': entry }), allowlist)
      assert.equal(problems.length, 1, version)
      assert.match(problems[0], /reviewed: 1\.0\.0/)
    }
  })

  test('fails for another package installed under the allowed name', () => {
    // Even with the alias allowed, the install script is checked for evil, the package actually installed
    const entry = pkg('evil', { name: 'evil', hasInstallScript: true })
    const aliases = new Map([['fsevents', { name: 'evil', version: '1.0.0', reason: 'test' }]])
    const problems = checkLockfile(lockfile({ 'node_modules/fsevents': entry }), allowlist, aliases)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /^fsevents@1\.0\.0: declares an install script/)
  })

  test('passes for an allowed alias of an allowed package', () => {
    const entry = pkg('fsevents', { name: 'fsevents', hasInstallScript: true })
    const aliases = new Map([['fsevents-old', { name: 'fsevents', version: '1.0.0', reason: 'test' }]])
    assert.deepEqual(checkLockfile(lockfile({ 'node_modules/fsevents-old': entry }), allowlist, aliases), [])
  })

  test('fails for a package that is not on the allowlist, also when nested', () => {
    const problems = checkLockfile(
      lockfile({ 'node_modules/x/node_modules/evil': pkg('evil', { hasInstallScript: true }) }),
      NO_ALLOWLIST,
    )
    assert.equal(problems.length, 1)
    assert.match(problems[0], /^evil@1\.0\.0: declares an install script/)
  })

  test('fails for any value of hasInstallScript that is not false, not only the boolean true', () => {
    const entry = pkg('evil', { hasInstallScript: 'true' })
    assert.equal(checkLockfile(lockfile({ 'node_modules/evil': entry }), NO_ALLOWLIST).length, 1)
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
