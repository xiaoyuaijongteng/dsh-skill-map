/**
 * Offline smoke test for the companion-plugin detection (lib/peers.js).
 *
 * Builds throwaway DSH profile trees in the OS temp dir so the user's own
 * profile is never read. Run: node scripts/smoke-peers.mjs
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
let checks = 0
function ok(label, condition, detail) {
  checks += 1
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ✓ ${label}`)
}

const { KNOWN_PEERS, detectPeers, peersPayload } = await import(pathToFileURL(resolve(root, 'lib/peers.js')).href)

// The test process may inherit the real profile location from the harness shell.
delete process.env.DSH_PROFILE_DIR
delete process.env.DSH_PROFILE

const fixtureRoot = await mkdtemp(join(tmpdir(), 'dsh-skill-map-peers-'))

async function writeJson(file, value) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(value, null, 2), 'utf8')
}

async function writeText(file, text) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, text, 'utf8')
}

/** Create a profile dir with a package.json and optional installed packages. */
async function makeProfile(home, name, { dependencies = [], bundles = [], optional = [] } = {}) {
  const dir = join(home, 'profiles', name)
  const pkg = {
    name: `profile-${name}`,
    private: true,
    dependencies: Object.fromEntries(dependencies.map((dep) => [dep, '^1.0.0'])),
  }
  if (optional.length > 0) pkg.optionalDependencies = Object.fromEntries(optional.map((dep) => [dep, '^1.0.0']))
  if (bundles.length > 0) pkg.dsh = { profile: { bundles } }
  await writeJson(join(dir, 'package.json'), pkg)
  return dir
}

async function installPkg(profileDir, name, { version = '0.1.0', files = [] } = {}) {
  const dir = join(profileDir, 'node_modules', ...name.split('/'))
  await writeJson(join(dir, 'package.json'), { name, version })
  for (const file of files) await writeText(join(dir, file), '// fixture\n')
  return dir
}

try {
  // 1. An empty home reports no peers and says which profiles were inspected.
  const emptyHome = join(fixtureRoot, 'empty')
  const webDir = await makeProfile(emptyHome, 'web', { bundles: ['dsh-skill-map'] })
  const empty = detectPeers({ dshHome: emptyHome })
  ok('empty profile reports no peers', Array.isArray(empty.peers) && empty.peers.length === 0)
  ok(
    'the web profile is still listed as inspected',
    empty.profiles.length === 1 && empty.profiles[0].name === 'web' && resolve(empty.profiles[0].dir) === resolve(webDir),
  )
  ok('a missing DSH home yields an empty report instead of throwing', detectPeers({ dshHome: join(fixtureRoot, 'nope') }).peers.length === 0)

  // 2. The known editors: the GUI one is the real conflict.
  const conflictHome = join(fixtureRoot, 'conflict')
  const conflictProfile = await makeProfile(conflictHome, 'web', { dependencies: ['dsh-plugin-skill-manager-gui'] })
  await installPkg(conflictProfile, 'dsh-plugin-skill-manager-gui', { version: '0.1.5' })
  const conflict = detectPeers({ dshHome: conflictHome })
  const conflictPeer = conflict.peers[0]
  ok(
    'the GUI skill manager is reported as a conflict with its version',
    conflict.peers.length === 1 &&
      conflictPeer.id === 'skill-manager-gui' &&
      conflictPeer.kind === 'conflict' &&
      conflictPeer.version === '0.1.5' &&
      conflictPeer.ambiguous === false,
    JSON.stringify(conflictPeer),
  )
  ok(
    'conflict peers carry their title, detail and advice',
    typeof conflictPeer.title === 'string' &&
      conflictPeer.title.length > 0 &&
      typeof conflictPeer.detail === 'string' &&
      conflictPeer.detail.includes('SKILL.md') &&
      typeof conflictPeer.advice === 'string' &&
      conflictPeer.advice.length > 0,
  )
  ok('the package name is reported verbatim', conflictPeer.packageName === 'dsh-plugin-skill-manager-gui')

  // 3. Same npm name, two upstream projects: the installed layout decides.
  const sulfideHome = join(fixtureRoot, 'sulfide')
  const sulfideProfile = await makeProfile(sulfideHome, 'web', { bundles: ['dsh-skill-manager'] })
  await installPkg(sulfideProfile, 'dsh-skill-manager', { files: ['lib/skill-repo.js', 'lib/skill-zip.js'] })
  const sulfide = detectPeers({ dshHome: sulfideHome })
  ok(
    'the sulfide2085 layout (skill-repo.js) is recognised as compatible',
    sulfide.peers.length === 1 &&
      sulfide.peers[0].id === 'skill-manager-sulfide2085' &&
      sulfide.peers[0].kind === 'compatible' &&
      sulfide.peers[0].ambiguous === false,
    JSON.stringify(sulfide.peers[0]),
  )

  const clapHome = join(fixtureRoot, 'clapeill')
  const clapProfile = await makeProfile(clapHome, 'web', { dependencies: ['dsh-skill-manager'] })
  await installPkg(clapProfile, 'dsh-skill-manager', { files: ['lib/provider.js', 'lib/core.js'] })
  const clap = detectPeers({ dshHome: clapHome })
  ok(
    'the CLAPEILL layout (provider.js) is recognised as informational only',
    clap.peers.length === 1 &&
      clap.peers[0].id === 'skill-manager-clapeill' &&
      clap.peers[0].kind === 'info' &&
      clap.peers[0].ambiguous === false,
    JSON.stringify(clap.peers[0]),
  )

  const unknownHome = join(fixtureRoot, 'unknown')
  const unknownProfile = await makeProfile(unknownHome, 'web', { dependencies: ['dsh-skill-manager'] })
  await installPkg(unknownProfile, 'dsh-skill-manager', { files: ['lib/index.js'] })
  const unknown = detectPeers({ dshHome: unknownHome })
  ok(
    'an indistinguishable dsh-skill-manager is flagged ambiguous instead of guessed',
    unknown.peers.length === 1 &&
      unknown.peers[0].id === 'skill-manager-unknown' &&
      unknown.peers[0].ambiguous === true &&
      unknown.peers[0].version === '0.1.0',
    JSON.stringify(unknown.peers[0]),
  )

  // 4. Wisdoverse is listed under its scoped npm name, declared as a bundle.
  const wisHome = join(fixtureRoot, 'wisdoverse')
  await makeProfile(wisHome, 'web', { bundles: ['@wisdoverse/dsh-skills-manager'] })
  const wis = detectPeers({ dshHome: wisHome })
  ok(
    'the Wisdoverse bundle is reported as informational',
    wis.peers.length === 1 && wis.peers[0].id === 'skills-manager-wisdoverse' && wis.peers[0].kind === 'info',
    JSON.stringify(wis.peers[0]),
  )
  ok('a declared-but-uninstalled package has a null version', wis.peers[0].version === null)

  // 5. Optional dependencies and multiple profiles.
  const multiHome = join(fixtureRoot, 'multi')
  await makeProfile(multiHome, 'headless', { optional: ['dsh-plugin-skill-manager-gui'] })
  await makeProfile(multiHome, 'web', { bundles: ['dsh-skill-map', '@wisdoverse/dsh-skills-manager'] })
  const multi = detectPeers({ dshHome: multiHome })
  ok(
    'profiles are scanned in name order and the same peer is reported once',
    multi.profiles.map((item) => item.name).join(',') === 'headless,web' &&
      multi.peers.length === 2 &&
      multi.peers[0].id === 'skill-manager-gui' &&
      multi.peers[0].profile === 'headless' &&
      multi.peers[1].profile === 'web',
    JSON.stringify(multi.profiles.map((item) => item.name)),
  )
  ok(
    'the headless profile was found through optionalDependencies',
    multi.peers.some((peer) => peer.id === 'skill-manager-gui' && peer.profile === 'headless' && peer.sources.dependency === true),
  )

  // 6. Broken profile data never breaks the catalogue.
  const brokenHome = join(fixtureRoot, 'broken')
  const brokenDir = join(brokenHome, 'profiles', 'web')
  await mkdir(brokenDir, { recursive: true })
  await writeFile(join(brokenDir, 'package.json'), '{ this is not json', 'utf8')
  const broken = detectPeers({ dshHome: brokenHome })
  ok('an unreadable profile package.json is skipped silently', broken.peers.length === 0)

  // 7. Payload is the compact, JSON-safe form stored in the catalogue.
  const payload = peersPayload({ dshHome: conflictHome })
  const payloadPeer = payload.peers[0]
  ok(
    'peersPayload keeps the fields the panel renders',
    typeof payload.profiles[0]?.dir === 'string' &&
      payloadPeer.id === 'skill-manager-gui' &&
      payloadPeer.kind === 'conflict' &&
      payloadPeer.title === conflictPeer.title &&
      payloadPeer.detail === conflictPeer.detail &&
      payloadPeer.advice === conflictPeer.advice &&
      payloadPeer.profile === 'web',
  )
  ok('peersPayload round-trips through JSON', JSON.parse(JSON.stringify(payload)).peers.length === 1)

  // 8. The candidate table itself.
  ok('the candidate table has unique ids', new Set(KNOWN_PEERS.map((item) => item.id)).size === KNOWN_PEERS.length)
  ok(
    'exactly one known peer is a conflict and it is the GUI editor',
    KNOWN_PEERS.filter((item) => item.kind === 'conflict').length === 1 &&
      KNOWN_PEERS.find((item) => item.kind === 'conflict').packageName === 'dsh-plugin-skill-manager-gui',
  )
  ok(
    'every candidate carries a title, detail and advice',
    KNOWN_PEERS.every(
      (item) =>
        typeof item.title === 'string' &&
        item.title.length > 0 &&
        typeof item.detail === 'string' &&
        item.detail.length > 0 &&
        typeof item.advice === 'string' &&
        item.advice.length > 0,
    ),
  )
} finally {
  await rm(fixtureRoot, { recursive: true, force: true })
}

console.log(`\n${checks} checks passed (peers).`)
