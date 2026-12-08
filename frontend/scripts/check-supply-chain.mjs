// Checks the npm supply-chain settings before `npm ci` runs (docs/adr/0007-npm-supply-chain-checks.md).
// Uses only Node built-ins, so no package code runs while checking the packages. Needs Node 24.2 or later.
//
//   node scripts/check-supply-chain.mjs
//
// 1. `.npmrc` keeps `ignore-scripts=true` and sets nothing else (a `registry=` line could send installs elsewhere).
// 2. package-lock.json is the lockfile npm uses (no npm-shrinkwrap.json, which npm would prefer).
// 3. Every package in package-lock.json is the npm registry tarball of its own name and version, with a sha512
//    integrity hash, and no npm alias installs a package under another name unless that alias is on the allowlist
//    below. The hash only proves we get the file the lockfile names, so the lockfile must name the right file.
// 4. No package declares an install script unless that package and version are on the allowlist below. The
//    script would not run, but a package that starts shipping one is a classic sign of a hijacked release: a
//    person should look first.
//
// The checks are strict on purpose: anything they do not recognise fails, and a person decides.

import { existsSync, readFileSync } from 'node:fs'

const REGISTRY = 'https://registry.npmjs.org/'

// Packages allowed to declare an install script: name -> the reviewed version, with the reason. Adding a package
// or bumping its version is a reviewed decision, so a new release of an allowed package is flagged as well.
export const ALLOWED_INSTALL_SCRIPTS = new Map([
  [
    'fsevents',
    {
      version: '2.3.3',
      reason: 'macOS-only file watcher, optional dependency of Vite; never installed on Windows or Linux',
    },
  ],
])

// npm aliases allowed in the lockfile: folder name -> the package and version it installs, with the reason. An alias
// ("string-width-cjs": "npm:string-width@^4.2.0") puts a package in a folder of another name, which is also how a
// hostile lockfile would hide one, so each alias is a reviewed decision in a PR of its own
// (docs/adr/0008-npm-alias-allowlist.md). A new version of the aliased package is flagged as well. Today we have
// none. An entry looks like:
//   ['string-width-cjs', { name: 'string-width', version: '4.2.3', reason: 'CommonJS copy for @isaacs/cliui (glob)' }]
export const ALLOWED_ALIASES = new Map()

// The only setting allowed in .npmrc, and its required value.
const REQUIRED_NPMRC = new Map([['ignore-scripts', 'true']])

// A package name as published on npm, optionally scoped. No "/" beyond the scope and no leading ".", so a name
// cannot walk to another path in the tarball URL. Upper case is allowed for old packages.
const PACKAGE_NAME = /^(@[A-Za-z0-9~-][A-Za-z0-9._~-]*\/)?[A-Za-z0-9~-][A-Za-z0-9._~-]*$/
// An exact semver version; registry tarballs are always published under one.
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/
// A complete sha512 Subresource Integrity value: 64 bytes in base64.
const SHA512 = /^sha512-[A-Za-z0-9+/]{86}==$/

/** Returns a list of problems found in the text of an .npmrc file. */
export function checkNpmrc(text) {
  const problems = []
  const settings = new Map()
  // npm's ini parser starts a new line at any CR or LF, so a lone CR must too
  for (const rawLine of text.split(/[\r\n]+/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue
    const eq = line.indexOf('=')
    const key = (eq === -1 ? line : line.slice(0, eq)).trim()
    const value = eq === -1 ? 'true' : line.slice(eq + 1).trim()
    settings.set(key, value)
  }
  for (const [key, value] of settings) {
    if (!REQUIRED_NPMRC.has(key)) {
      problems.push(`.npmrc: unexpected setting "${key}" (only ${[...REQUIRED_NPMRC.keys()].join(', ')} is allowed)`)
    } else if (value !== REQUIRED_NPMRC.get(key)) {
      problems.push(`.npmrc: "${key}" must be ${REQUIRED_NPMRC.get(key)}, found "${value}"`)
    }
  }
  for (const [key, value] of REQUIRED_NPMRC) {
    if (!settings.has(key)) problems.push(`.npmrc: "${key}=${value}" is missing`)
  }
  return problems
}

/** Returns a list of problems found in a parsed package-lock.json (lockfileVersion 2 or 3). */
export function checkLockfile(
  lockfile,
  allowedInstallScripts = ALLOWED_INSTALL_SCRIPTS,
  allowedAliases = ALLOWED_ALIASES,
) {
  if (!lockfile.packages) return ['package-lock.json: no "packages" section (lockfileVersion 2 or 3 expected)']
  const problems = []
  for (const [path, entry] of Object.entries(lockfile.packages)) {
    if (path === '') continue // the project itself
    // Every package sits in the project's node_modules tree: node_modules/<name>(/node_modules/<name>)*.
    // Anything else is a workspace, a linked folder or a package placed elsewhere (e.g. src/node_modules/react,
    // where Vite would find it first). We use none. A link entry is a symlink even under node_modules: npm reads its
    // `resolved` as a folder path, never as a tarball URL, so it is rejected whatever else it says.
    const folders = path.startsWith('node_modules/') ? path.slice('node_modules/'.length).split('/node_modules/') : []
    if (folders.length === 0 || !folders.every((folder) => PACKAGE_NAME.test(folder)) || entry.link !== undefined) {
      problems.push(`${path}: not a package folder in the project's node_modules (workspace, link or other place)`)
      continue
    }
    // The folder the package is installed in, e.g. "react" or "@types/node". It is the name our code imports.
    const name = folders.at(-1)
    if (typeof entry.version !== 'string' || !VERSION.test(entry.version)) {
      problems.push(`${path}: not an exact version ("${entry.version}")`)
      continue
    }
    const id = `${name}@${entry.version}`
    // The package actually installed: npm writes `name` only for an alias ("react": "npm:other@1"), which installs
    // another package under the folder name. Its name goes into the tarball URL, so it must be a plain package name.
    const pkgName = entry.name ?? name
    if (typeof pkgName !== 'string' || !PACKAGE_NAME.test(pkgName)) {
      problems.push(`${id}: installs "${pkgName}", which is not a package name`)
      continue
    }
    if (pkgName !== name) {
      const allowed = allowedAliases.get(name)
      if (!allowed || allowed.name !== pkgName || allowed.version !== entry.version) {
        problems.push(
          `${id}: installs the package "${pkgName}" under another name (npm alias), and this alias is not on the ` +
            'allowlist' +
            (allowed ? ` (reviewed: ${allowed.name}@${allowed.version})` : '') +
            '. Find out why before merging; if it is legitimate, update ALLOWED_ALIASES in a PR of its own.',
        )
      }
    }
    // Bundled packages ship inside another package's tarball, so npm writes no resolved or integrity for them, and
    // only then may they be missing. bundleDependencies and inBundle are lockfile text too, and when the tarball
    // lacks a "bundled" package npm fetches it on its own from `resolved`. So whatever is written is always checked.
    const bundled = entry.inBundle === true && isUnderBundlingPackage(lockfile.packages, path)
    // The exact tarball of this package and version, so the lockfile cannot put another package in this folder.
    const tarball = `${REGISTRY}${pkgName}/-/${pkgName.split('/').pop()}-${entry.version}.tgz`
    if (!(bundled && entry.resolved === undefined) && entry.resolved !== tarball) {
      problems.push(`${id}: resolved from "${entry.resolved ?? '(nothing)'}", expected ${tarball}`)
    }
    if (!(bundled && entry.integrity === undefined) && !SHA512.test(entry.integrity ?? '')) {
      problems.push(`${id}: integrity is not a single complete sha512 hash ("${entry.integrity ?? '(nothing)'}")`)
    }
    if (entry.hasInstallScript) {
      // By the package actually installed, so an alias cannot borrow the entry of the package its folder is named after
      const allowed = allowedInstallScripts.get(pkgName)
      if (!allowed || allowed.version !== entry.version) {
        problems.push(
          `${id}: declares an install script and this version is not on the allowlist` +
            (allowed ? ` (reviewed: ${allowed.version})` : '') +
            '. Find out why before merging; if it is legitimate, update ALLOWED_INSTALL_SCRIPTS in a PR of its own.',
        )
      }
    }
  }
  return problems
}

/**
 * Whether the bundled package at `path` sits under a package that declares bundleDependencies. npm marks the
 * bundled packages and their own dependencies as inBundle, so the bundling package is the nearest one above
 * `path` that is not inBundle itself. A top-level package is never under one.
 */
function isUnderBundlingPackage(packages, path) {
  let parentEnd = path.lastIndexOf('/node_modules/')
  while (parentEnd !== -1) {
    const parent = packages[path.slice(0, parentEnd)]
    if (parent === undefined) return false
    if (!parent.inBundle) {
      const bundled = parent.bundleDependencies
      return bundled === true || (Array.isArray(bundled) && bundled.length > 0)
    }
    parentEnd = path.lastIndexOf('/node_modules/', parentEnd - 1)
  }
  return false
}

function main() {
  const dir = new URL('../', import.meta.url)
  const problems = [
    ...(existsSync(new URL('npm-shrinkwrap.json', dir))
      ? ['npm-shrinkwrap.json: npm would install from it instead of package-lock.json; remove it']
      : []),
    ...checkNpmrc(readFileSync(new URL('.npmrc', dir), 'utf8')),
    ...checkLockfile(JSON.parse(readFileSync(new URL('package-lock.json', dir), 'utf8'))),
  ]
  if (problems.length > 0) {
    console.error('Supply-chain check failed (docs/adr/0007-npm-supply-chain-checks.md):')
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exit(1)
  }
  console.log('Supply-chain check passed: .npmrc and package-lock.json are as expected.')
}

// Run when started with node, not when imported by the tests. An older Node without import.meta.main must fail
// loudly: a check that silently does nothing would look like a pass.
if (import.meta.main === undefined) throw new Error('check-supply-chain.mjs needs Node 24.2 or later')
if (import.meta.main) main()
