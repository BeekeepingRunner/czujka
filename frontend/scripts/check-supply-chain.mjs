// Checks the npm supply-chain settings before `npm ci` runs (docs/adr/0006-dependency-supply-chain.md).
// Uses only Node built-ins, so no package code runs while checking the packages.
//
//   node scripts/check-supply-chain.mjs
//
// 1. `.npmrc` keeps `ignore-scripts=true` and sets nothing else (a `registry=` line could send installs elsewhere).
// 2. Every package in package-lock.json comes from the npm registry with a sha512 integrity hash. The hash only
//    proves we get the file the lockfile names, so the lockfile must name the real registry.
// 3. No package declares an install script unless it is on the allowlist below. The script would not run, but a
//    package that starts shipping one is a classic sign of a hijacked release: a person should look first.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const REGISTRY = 'https://registry.npmjs.org/'

// Packages allowed to declare an install script, with the reason. Adding one is a reviewed decision.
export const ALLOWED_INSTALL_SCRIPTS = new Map([
  ['fsevents', 'macOS-only file watcher, optional dependency of Vite; never installed on Windows or Linux'],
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
    if (entry.inBundle) continue // shipped inside its parent's tarball, covered by the parent's integrity
    const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    if (typeof entry.resolved !== 'string' || !entry.resolved.startsWith(REGISTRY)) {
      problems.push(`${name}: resolved from "${entry.resolved ?? '(nothing)'}", not from ${REGISTRY}`)
    }
    if (typeof entry.integrity !== 'string' || !entry.integrity.startsWith('sha512-')) {
      problems.push(`${name}: no sha512 integrity hash`)
    }
    if (entry.hasInstallScript && !allowedInstallScripts.has(name)) {
      problems.push(
        `${name}@${entry.version}: declares an install script and is not on the allowlist. Find out why before ` +
          'merging; if it is legitimate, add it to ALLOWED_INSTALL_SCRIPTS with the reason.',
      )
    }
  }
  return problems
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
