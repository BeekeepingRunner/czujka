// Checks the npm supply-chain settings before `npm ci` runs (docs/adr/0006-dependency-supply-chain.md).
// Uses only Node built-ins, so no package code runs while checking the packages.
//
//   node scripts/check-supply-chain.mjs
//
// 1. `.npmrc` keeps `ignore-scripts=true` and sets nothing else (a `registry=` line could send installs elsewhere).
// 2. Every package in package-lock.json is the npm registry tarball of its own name and version, with a sha512
//    integrity hash, and no npm alias installs a package under another name. The hash only proves we get the file
//    the lockfile names, so the lockfile must name the right file.
// 3. No package declares an install script unless that package and version are on the allowlist below. The
//    script would not run, but a package that starts shipping one is a classic sign of a hijacked release: a
//    person should look first.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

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

// The only setting allowed in .npmrc, and its required value.
const REQUIRED_NPMRC = new Map([['ignore-scripts', 'true']])

/** Returns a list of problems found in the text of an .npmrc file. */
export function checkNpmrc(text) {
  const problems = []
  const settings = new Map()
  for (const rawLine of text.split(/\r?\n/)) {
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
export function checkLockfile(lockfile, allowedInstallScripts = ALLOWED_INSTALL_SCRIPTS) {
  if (!lockfile.packages) return ['package-lock.json: no "packages" section (lockfileVersion 2 or 3 expected)']
  const problems = []
  for (const [path, entry] of Object.entries(lockfile.packages)) {
    if (path === '') continue // the project itself
    const folderStart = path.lastIndexOf('node_modules/')
    if (folderStart === -1) {
      // A workspace or a linked local folder. We use none, so every package comes from the registry.
      problems.push(`${path}: not installed from the registry (workspace or link)`)
      continue
    }
    // The folder the package is installed in, e.g. "react" or "@types/node". It is the name our code imports.
    const name = path.slice(folderStart + 'node_modules/'.length)
    // An npm alias ("react": "npm:other@1") installs another package under this name. We use none.
    if (entry.name !== undefined && entry.name !== name) {
      problems.push(`${name}: installs the package "${entry.name}" under another name (npm alias)`)
    }
    // Bundled packages ship inside their parent's tarball and are covered by the parent's integrity hash. The
    // inBundle flag is only text in the lockfile, so it counts only when the parent really bundles the package.
    if (!(entry.inBundle && isBundledByParent(lockfile.packages, path, name))) {
      // The exact tarball of this name and version, so the lockfile cannot put another package in this folder.
      const tarball = `${REGISTRY}${name}/-/${name.split('/').pop()}-${entry.version}.tgz`
      if (entry.resolved !== tarball) {
        problems.push(`${name}@${entry.version}: resolved from "${entry.resolved ?? '(nothing)'}", expected ${tarball}`)
      }
      if (typeof entry.integrity !== 'string' || !entry.integrity.startsWith('sha512-')) {
        problems.push(`${name}@${entry.version}: no sha512 integrity hash`)
      }
    }
    if (entry.hasInstallScript) {
      const allowed = allowedInstallScripts.get(name)
      if (allowed?.version !== entry.version) {
        problems.push(
          `${name}@${entry.version}: declares an install script and this version is not on the allowlist` +
            (allowed ? ` (reviewed: ${allowed.version})` : '') +
            '. Find out why before merging; if it is legitimate, update ALLOWED_INSTALL_SCRIPTS in a PR of its own.',
        )
      }
    }
  }
  return problems
}

/** Whether the package at `path` is listed in the bundleDependencies of the package it is nested in. */
function isBundledByParent(packages, path, name) {
  const parentEnd = path.lastIndexOf('/node_modules/')
  if (parentEnd === -1) return false // a top-level package has no parent that could bundle it
  const bundled = packages[path.slice(0, parentEnd)]?.bundleDependencies
  return bundled === true || (Array.isArray(bundled) && bundled.includes(name))
}

function main() {
  const dir = new URL('../', import.meta.url)
  const problems = [
    ...checkNpmrc(readFileSync(new URL('.npmrc', dir), 'utf8')),
    ...checkLockfile(JSON.parse(readFileSync(new URL('package-lock.json', dir), 'utf8'))),
  ]
  if (problems.length > 0) {
    console.error('Supply-chain check failed (docs/adr/0006-dependency-supply-chain.md):')
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exit(1)
  }
  console.log('Supply-chain check passed: .npmrc and package-lock.json are as expected.')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
