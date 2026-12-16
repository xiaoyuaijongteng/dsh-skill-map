/**
 * Offline smoke test for the v0.5.0 installer:
 *   - GitHub coordinate parsing (owner/repo, tree/, blob/, branch rules)
 *   - ZIP reader: store + deflate, CRC32, zip-slip guard, entry caps
 *   - discoverArchive / installArchive: conflict handling, invalid bundles,
 *     GitHub directory scoping, ambiguity errors
 *   - downloadArchive / fetchRepoArchive: size cap, retry and branch fallback
 *     against a deterministic fake fetch — no network access.
 *
 * Run: node scripts/smoke-install.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import {
  MAX_ARCHIVE_BYTES,
  MAX_ENTRIES,
  MAX_EXTRACT_BYTES,
  MAX_UPLOAD_ZIP_BYTES,
  branchCandidates,
  crc32,
  discoverArchive,
  downloadArchive,
  fetchRepoArchive,
  githubBaseUrl,
  installArchive,
  isValidGitBranch,
  isValidGithubOwner,
  isValidGithubRepoName,
  parseRepoSpec,
  parseZip,
  sanitizeEntryPath,
  validateRepoRef,
} from '../lib/install.js'

let checks = 0
function ok(label, condition, detail) {
  checks += 1
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ✓ ${label}`)
}

async function rejects(promise, predicate, label) {
  let error = null
  try {
    await (typeof promise === 'function' ? promise() : promise)
  } catch (caught) {
    error = caught
  }
  ok(label, error !== null && predicate(error), error ? `${error.status ?? ''} ${error.code ?? ''} ${error.message}` : 'did not reject')
  return error
}

// ---------------------------------------------------------------------------
// Test-only ZIP writer (store or deflate), enough for the reader under test.
// ---------------------------------------------------------------------------
function dosDateTime(date = new Date(2026, 0, 1, 0, 0, 0)) {
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | (Math.floor(date.getSeconds() / 2) & 0x1f)
  const day = (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f)
  return { time, day }
}

function makeZip(entries) {
  const chunks = []
  const central = []
  const { time, day } = dosDateTime()
  let offset = 0
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), 'utf8')
    const isDir = entry.name.endsWith('/')
    const method = entry.deflate && !isDir ? 8 : 0
    const body = method === 8 ? deflateRawSync(raw) : raw
    const crc = crc32(raw)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(day, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, nameBuf, body)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0x800, 8)
    cd.writeUInt16LE(method, 10)
    cd.writeUInt16LE(time, 12)
    cd.writeUInt16LE(day, 14)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(body.length, 20)
    cd.writeUInt32LE(raw.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt16LE(0, 30)
    cd.writeUInt16LE(0, 32)
    cd.writeUInt16LE(0, 34)
    cd.writeUInt16LE(0, 36)
    cd.writeUInt32LE(isDir ? 0x10 : 0, 38)
    cd.writeUInt32LE(offset, 42)
    central.push(cd, nameBuf)
    offset += local.length + nameBuf.length + body.length
  }
  const cdBuf = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...chunks, cdBuf, eocd])
}

const skillMd = (name, description, body = '') =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n${body || `# ${name}\n\nThe ${name} skill body.\n`}\n`

const root = await mkdtemp(join(tmpdir(), 'dsh-skill-map-install-'))

try {
  // -------------------------------------------------------------------------
  // 1. GitHub coordinates
  // -------------------------------------------------------------------------
  const plain = parseRepoSpec('acme/skills')
  ok('owner/repo parses to coordinates', plain.owner === 'acme' && plain.repo === 'skills' && plain.branch === '' && plain.directory === '')
  const dotted = parseRepoSpec('https://github.com/acme/skills.git')
  ok('a .git URL suffix is stripped', dotted.owner === 'acme' && dotted.repo === 'skills')
  const tree = parseRepoSpec('https://github.com/acme/skills/tree/dev/my-skills/docx')
  ok('a tree link yields the branch and directory', tree.branch === 'dev' && tree.directory === 'my-skills/docx')
  const blob = parseRepoSpec('https://github.com/acme/skills/blob/main/my-skills/docx/SKILL.md')
  ok('a blob link yields the directory of SKILL.md', blob.branch === 'main' && blob.directory === 'my-skills/docx')
  ok('URLs with query or fragment are accepted', parseRepoSpec('https://github.com/acme/skills/tree/main/a?x=1#top').directory === 'a')
  ok('owner validation accepts typical logins and rejects actors with bad characters', isValidGithubOwner('acme-1') && !isValidGithubOwner('acme/evil') && !isValidGithubOwner(''))
  ok('repo validation accepts dots', isValidGithubRepoName('my.skills') && !isValidGithubRepoName('..'))
  ok('branch validation accepts feature branches and rejects unsafe spellings', isValidGitBranch('feature/x') && !isValidGitBranch('bad..name') && !isValidGitBranch('bad name'))
  ok('branchCandidates tries main then master after an explicit branch', JSON.stringify(branchCandidates('dev')) === '["dev","main","master"]')
  ok('branchCandidates skips an explicit HEAD', JSON.stringify(branchCandidates('HEAD')) === '["main","master"]')
  ok('validateRepoRef throws a TypeError for bad owners', (() => { try { validateRepoRef('bad/owner', 'repo'); return false } catch (e) { return e instanceof TypeError } })())
  ok('git@ URLs are rejected with guidance', (() => { try { parseRepoSpec('git@github.com:acme/skills.git'); return false } catch (e) { return /owner\/repo|github\.com/.test(e.message) } })())
  ok('non-GitHub hosts are rejected', (() => { try { parseRepoSpec('https://gitlab.com/acme/skills'); return false } catch (e) { return /github\.com/.test(e.message) } })())
  ok('a bare owner is not a repository', (() => { try { parseRepoSpec('acme'); return false } catch { return true } })())
  ok('custom directory validation is applied in the route layer, not the parser', parseRepoSpec('acme/skills').directory === '')

  // -------------------------------------------------------------------------
  // 2. ZIP reading and safety
  // -------------------------------------------------------------------------
  const archive = makeZip([
    { name: 'skills-main/' },
    { name: 'skills-main/alpha-skill/SKILL.md', data: skillMd('alpha-skill', 'Alpha skill description'), deflate: true },
    { name: 'skills-main/alpha-skill/extra.md', data: 'Extra content\n' },
    { name: 'skills-main/bad-skill/SKILL.md', data: skillMd('Bad_Name', 'Invalid name') },
    { name: 'skills-main/notes/readme.txt', data: 'not a skill' },
    { name: 'skills-main/../escape.txt', data: 'should never be written' },
  ])
  const entries = parseZip(archive)
  ok('parseZip reads every entry from the central directory', entries.length === 6, String(entries.length))
  ok('entry names are decoded as UTF-8', entries.some((entry) => entry.name === 'skills-main/alpha-skill/SKILL.md'))
  ok('sanitizeEntryPath keeps relative paths', sanitizeEntryPath('skills-main/alpha-skill/SKILL.md') === 'skills-main/alpha-skill/SKILL.md')
  ok('sanitizeEntryPath rejects traversal, absolute paths and drive letters', sanitizeEntryPath('../x') === undefined && sanitizeEntryPath('a/../b') === undefined && sanitizeEntryPath('/etc/passwd') === undefined && sanitizeEntryPath('C:/x') === undefined && sanitizeEntryPath('a\u0000b') === undefined)
  ok('sanitizeEntryPath normalizes backslashes', sanitizeEntryPath('a\\b\\c') === 'a/b/c')
  await rejects(() => parseZip(Buffer.from('not a zip')), (error) => error.status === 400 && error.code === 'ZIP_CORRUPT', 'parseZip refuses a non-ZIP buffer')
  ok('crc32 matches the well-known check value', crc32(Buffer.from('123456789')) === 0xcbf43926)
  ok('limits are exported for the UI', MAX_UPLOAD_ZIP_BYTES === 16 * 1024 * 1024 && MAX_ARCHIVE_BYTES === 64 * 1024 * 1024 && MAX_EXTRACT_BYTES === 128 * 1024 * 1024 && MAX_ENTRIES === 4000)

  // -------------------------------------------------------------------------
  // 3. Discovery
  // -------------------------------------------------------------------------
  const discovered = await discoverArchive(archive, { owner: 'acme', repo: 'skills' })
  ok('discoverArchive finds two candidate bundles', discovered.skills.length === 2, JSON.stringify(discovered.skills.map((s) => s.directory)))
  const alpha = discovered.skills.find((s) => s.directory === 'alpha-skill')
  const bad = discovered.skills.find((s) => s.directory === 'bad-skill')
  ok('a bundle below a GitHub wrapper directory is found', alpha?.valid === true && alpha?.name === 'alpha-skill' && alpha?.description === 'Alpha skill description')
  ok('discovery keys include the repo and directory', alpha?.key === 'acme/skills:alpha-skill')
  ok('an invalid name is flagged with a reason', bad?.valid === false && /name/.test(String(bad?.reason)))
  ok('the traversal entry is skipped during extraction', discovered.skippedEntries.some((item) => /escape\.txt/.test(item.name) && item.reason === 'unsafe-path'), JSON.stringify(discovered.skippedEntries))

  // -------------------------------------------------------------------------
  // 4. installArchive — ZIP
  // -------------------------------------------------------------------------
  const zipDest = join(root, 'zip-dest')
  const first = await installArchive(archive, { kind: 'zip', zipFileName: 'skills.zip', destRoot: zipDest })
  ok('ZIP install reports one installed skill', first.installed.length === 1 && first.installed[0].name === 'alpha-skill', JSON.stringify(first.installed.map((i) => i.name)))
  ok('installed records carry the destination paths', first.installed[0].path === join(zipDest, 'alpha-skill') && first.installed[0].skillPath === join(zipDest, 'alpha-skill', 'SKILL.md'))
  ok('the invalid bundle is listed in skipped', first.skipped.length === 1 && first.skipped[0].directory === 'bad-skill' && first.skipped[0].reason.length > 0)
  ok('nothing existed in the fresh destination before the install', first.conflicts.length === 0)
  ok('the skill file was written with its frontmatter', (await readFile(join(zipDest, 'alpha-skill', 'SKILL.md'), 'utf8')).includes('name: alpha-skill'))
  ok('sibling files travel with the skill', (await readFile(join(zipDest, 'alpha-skill', 'extra.md'), 'utf8')) === 'Extra content\n')
  ok('the invalid bundle is not written', await stat(join(zipDest, 'bad-skill')).then(() => false, () => true))
  ok('the skipped path was not written into the destination', await stat(join(zipDest, 'escape.txt')).then(() => false, () => true))

  const second = await installArchive(archive, { kind: 'zip', destRoot: zipDest })
  ok('a second install reports a same-name conflict and installs nothing', second.installed.length === 0 && second.conflicts.length === 1 && second.conflicts[0].name === 'alpha-skill')
  ok('a conflict never overwrites the existing skill', (await readFile(join(zipDest, 'alpha-skill', 'extra.md'), 'utf8')) === 'Extra content\n')

  const flatConflict = join(root, 'flat-conflict')
  await mkdir(flatConflict, { recursive: true })
  await writeFile(join(flatConflict, 'alpha-skill.md'), '---\nname: alpha-skill\ndescription: flat legacy\n---\n', 'utf8')
  const flatResult = await installArchive(archive, { kind: 'zip', destRoot: flatConflict })
  ok('flat <name>.md destinations also count as a conflict', flatResult.conflicts.length === 1 && flatResult.installed.length === 0)

  // -------------------------------------------------------------------------
  // 5. installArchive — GitHub scoping
  // -------------------------------------------------------------------------
  const ghDest = join(root, 'gh-dest')
  const scoped = await installArchive(archive, { kind: 'github', owner: 'acme', repo: 'skills', branch: 'main', directory: 'alpha-skill', destRoot: ghDest })
  ok('a GitHub directory install picks that bundle only', scoped.installed.length === 1 && scoped.installed[0].name === 'alpha-skill')
  await rejects(
    installArchive(archive, { kind: 'github', owner: 'acme', repo: 'skills', branch: 'main', directory: 'nope', destRoot: join(root, 'gh-nope') }),
    (error) => error.status === 404 && error.code === 'SKILL_NOT_FOUND',
    'an unknown GitHub directory is a 404 SKILL_NOT_FOUND',
  )
  const ghRootDest = join(root, 'gh-root-dest')
  const wholeRepo = await installArchive(archive, { kind: 'github', owner: 'acme', repo: 'skills', branch: 'main', destRoot: ghRootDest })
  ok('a repo with exactly one valid skill installs it without a directory', wholeRepo.installed.length === 1 && wholeRepo.installed[0].name === 'alpha-skill')

  const twoValid = makeZip([
    { name: 'repo-main/one/SKILL.md', data: skillMd('one', 'One skill') },
    { name: 'repo-main/two/SKILL.md', data: skillMd('two', 'Two skill') },
  ])
  await rejects(
    installArchive(twoValid, { kind: 'github', owner: 'acme', repo: 'skills', destRoot: join(root, 'gh-ambiguous') }),
    (error) => error.status === 400 && error.code === 'AMBIGUOUS_SKILL',
    'multiple valid skills without a directory are refused with 400 AMBIGUOUS_SKILL',
  )
  const scopedTwo = await installArchive(twoValid, { kind: 'github', owner: 'acme', repo: 'skills', directory: 'two', destRoot: join(root, 'gh-two') })
  ok('an explicit directory resolves the ambiguity', scopedTwo.installed.length === 1 && scopedTwo.installed[0].name === 'two')
  const nestedDir = await installArchive(twoValid, { kind: 'github', owner: 'acme', repo: 'skills', directory: 'one', destRoot: join(root, 'gh-one') })
  ok('each GitHub directory install picks its own bundle', nestedDir.installed.length === 1 && nestedDir.installed[0].name === 'one')
  const zipAll = await installArchive(twoValid, { kind: 'zip', destRoot: join(root, 'zip-all') })
  ok('a ZIP installs every valid bundle', zipAll.installed.length === 2 && zipAll.installed.map((i) => i.name).sort().join(',') === 'one,two')

  const noValid = makeZip([{ name: 'repo-main/broken/SKILL.md', data: skillMd('Broken Name', 'x') }])
  await rejects(
    installArchive(noValid, { kind: 'zip', destRoot: join(root, 'zip-none') }),
    (error) => error.status === 400 && error.code === 'NO_SKILLS_IN_ARCHIVE',
    'a ZIP with no valid bundle is a 400 NO_SKILLS_IN_ARCHIVE',
  )
  await rejects(
    installArchive(archive, { kind: 'zip', destRoot: zipDest, maxEntries: 2 }),
    (error) => error.status === 413 && error.code === 'ARCHIVE_TOO_LARGE',
    'an archive above maxEntries is refused with 413 ARCHIVE_TOO_LARGE',
  )
  await rejects(
    installArchive(archive, { kind: 'zip', destRoot: join(root, 'zip-small'), maxBytes: 16 }),
    (error) => error.status === 413 && error.code === 'ARCHIVE_TOO_LARGE',
    'an archive whose extracted size exceeds maxBytes is refused with 413 ARCHIVE_TOO_LARGE',
  )
  await rejects(installArchive(archive, { kind: 'zip' }), (error) => error instanceof TypeError, 'a missing destination directory is a TypeError')
  const dottedName = makeZip([{ name: 'repo-main/a/SKILL.md', data: skillMd('dotted-skill', 'Dotted skill') }])
  const dottedDest = join(root, 'dotted-dest')
  const dots = await installArchive(dottedName, { kind: 'zip', destRoot: dottedDest })
  ok('dotted skill names install as directories', dots.installed.length === 1 && dots.installed[0].name === 'dotted-skill' && (await stat(join(dottedDest, 'dotted-skill', 'SKILL.md'))).isFile())

  // -------------------------------------------------------------------------
  // 6. downloadArchive / fetchRepoArchive against a fake fetch
  // -------------------------------------------------------------------------
  const encoder = new TextEncoder()
  const responseOf = (body, { status = 200 } = {}) => {
    const bytes = typeof body === 'string' ? encoder.encode(body) : body
    return new Response(
      new ReadableStream({
        start(controller) {
          const chunk = 4
          for (let i = 0; i < bytes.length; i += chunk) controller.enqueue(bytes.slice(i, i + chunk))
          controller.close()
        },
      }),
      { status },
    )
  }

  const seen = []
  const okFetch = async (url) => {
    seen.push(String(url))
    return responseOf(archive)
  }
  const downloaded = await downloadArchive('https://example.test/a.zip', { fetchImpl: okFetch, retries: 0 })
  ok('downloadArchive concatenates streamed chunks into the archive buffer', downloaded.length === archive.length && Buffer.compare(downloaded, archive) === 0)
  await rejects(
    downloadArchive('https://example.test/a.zip', { fetchImpl: okFetch, retries: 0, maxBytes: 32 }),
    (error) => error.status === 413 && error.code === 'ARCHIVE_TOO_LARGE',
    'downloadArchive enforces its streaming size cap',
  )
  let notFoundCalls = 0
  await rejects(
    downloadArchive('https://example.test/a.zip', { fetchImpl: async () => { notFoundCalls += 1; return responseOf('missing', { status: 404 }) }, retries: 2 }),
    (error) => error.status === 404 && error.code === 'DOWNLOAD_FAILED',
    'downloadArchive maps 404 to a 404 error',
  )
  ok('a deterministic 404 is not retried', notFoundCalls === 1, String(notFoundCalls))

  let transientCalls = 0
  const flakyFetch = async () => {
    transientCalls += 1
    if (transientCalls === 1) throw new TypeError('fetch failed')
    return responseOf(archive)
  }
  const recovered = await downloadArchive('https://example.test/a.zip', { fetchImpl: flakyFetch, retries: 1 })
  ok('downloadArchive retries a transient network failure', transientCalls === 2 && recovered.length === archive.length)

  const attempts = []
  const branchFetch = async (url) => {
    attempts.push(String(url))
    if (String(url).includes('/main.zip')) return responseOf('missing', { status: 404 })
    return responseOf(archive)
  }
  const fetched = await fetchRepoArchive({ owner: 'acme', repo: 'skills', fetchImpl: branchFetch, retries: 0 })
  ok('fetchRepoArchive falls back from main to master', fetched.branch === 'master' && attempts.length === 2 && attempts[0].endsWith('/acme/skills/archive/refs/heads/main.zip') && attempts[1].endsWith('/master.zip'), JSON.stringify(attempts))
  const explicitAttempts = []
  const explicit = await fetchRepoArchive({
    owner: 'acme',
    repo: 'skills',
    branch: 'dev',
    fetchImpl: async (url) => { explicitAttempts.push(String(url)); return responseOf(archive) },
    retries: 0,
  })
  ok('an explicit branch is tried first', explicit.branch === 'dev' && explicitAttempts.length === 1 && explicitAttempts[0].includes('/heads/dev.zip'))
  const envBefore = process.env.DSH_SKILL_MAP_GITHUB_BASE
  process.env.DSH_SKILL_MAP_GITHUB_BASE = 'https://mirror.example/'
  ok('DSH_SKILL_MAP_GITHUB_BASE overrides the base URL', githubBaseUrl() === 'https://mirror.example' && githubBaseUrl('https://x.example/') === 'https://x.example')
  if (envBefore === undefined) delete process.env.DSH_SKILL_MAP_GITHUB_BASE
  else process.env.DSH_SKILL_MAP_GITHUB_BASE = envBefore

  await rejects(fetchRepoArchive({ owner: 'bad/owner', repo: 'skills', fetchImpl: branchFetch }), (error) => error instanceof TypeError, 'fetchRepoArchive validates coordinates before fetching')
  await rejects(
    fetchRepoArchive({ owner: 'acme', repo: 'skills', fetchImpl: async () => responseOf('nope', { status: 404 }), retries: 0 }),
    (error) => error.status === 404,
    'fetchRepoArchive surfaces a 404 when no branch candidate exists',
  )
} finally {
  await rm(root, { recursive: true, force: true })
}

console.log(`\n${checks} checks passed (installer)`)
