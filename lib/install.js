/**
 * dsh-skill-map — install skills from a GitHub repository or a ZIP archive
 * (Phase 4, v0.5.0). Node-only, zero dependencies.
 *
 * The ZIP reader and the "download an archive, find SKILL.md directories,
 * install one directory bundle per skill" flow are adapted from
 * sulfide2085/dsh-skill-manager (lib/skill-zip.js, lib/skill-repo.js — MIT,
 * https://github.com/sulfide2085/dsh-skill-manager), rewritten for this
 * plugin's data layer. Deliberate differences:
 *   - no ZIP64 / encrypted entries / symlinks: unsupported archives are
 *     rejected, unsafe or symlink entries are skipped and reported;
 *   - hard caps on archive size, entry count and inflated bytes (zip-bomb);
 *   - only directory bundles that carry a valid SKILL.md are installed;
 *   - same-name destinations are never overwritten — they come back as
 *     conflicts so the user decides what to remove first.
 */
import { inflateRawSync } from 'node:zlib'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { parseFrontmatter } from './scan.js'

/** Largest archive we are willing to download from GitHub (bytes). */
export const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024
/** Largest total of inflated bytes we write out of one archive. */
export const MAX_EXTRACT_BYTES = 128 * 1024 * 1024
/** Largest entry count accepted from one archive. */
export const MAX_ENTRIES = 4000
/** Per-attempt download timeout. */
export const DOWNLOAD_TIMEOUT_MS = 60_000
/** Extra attempts after the first one for transient network failures. */
export const DOWNLOAD_RETRIES = 2
/** Largest ZIP a browser upload may carry (decoded bytes). */
export const MAX_UPLOAD_ZIP_BYTES = 16 * 1024 * 1024
/** Environment override for the GitHub base URL (mirror / tests). */
export const GITHUB_BASE_ENV = 'DSH_SKILL_MAP_GITHUB_BASE'

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SKIP_DIRS = new Set(['node_modules', '.git', '.github'])

function installError(status, message, code) {
  const error = new Error(message)
  error.status = status
  if (code) error.code = code
  return error
}

async function pathExists(target) {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// GitHub coordinates
// ---------------------------------------------------------------------------

export function isValidGithubOwner(owner) {
  return typeof owner === 'string' && owner.length > 0 && owner.length <= 39 && [...owner].every((c) => /[A-Za-z0-9-]/.test(c))
}

export function isValidGithubRepoName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 100 &&
    name !== '.' &&
    name !== '..' &&
    [...name].every((c) => /[A-Za-z0-9._-]/.test(c))
  )
}

export function isValidGitBranch(branch) {
  if (typeof branch !== 'string') return false
  if (branch.length === 0 || branch.toUpperCase() === 'HEAD') return true
  if (branch.length > 200) return false
  if (branch.startsWith('/') || branch.endsWith('/') || branch.includes('//')) return false
  if (branch.includes('@{') || branch.includes('..')) return false
  if ([...branch].some((c) => c < ' ' || c === '\u007f' || ' ~^:?*[\\#%'.includes(c))) return false
  return branch
    .split('/')
    .every((segment) => segment.length > 0 && !segment.startsWith('.') && !segment.endsWith('.') && !segment.endsWith('.lock'))
}

export function validateRepoRef(owner, repo, branch = '') {
  if (!isValidGithubOwner(owner) || !isValidGithubRepoName(repo)) {
    throw new TypeError(`无效的仓库地址：${owner}/${repo}`)
  }
  if (!isValidGitBranch(branch)) throw new TypeError(`无效的分支名：${branch}`)
}

/** Branch candidates: explicit branch, then main, then master (deduped). */
export function branchCandidates(branch = '') {
  const candidates = []
  if (typeof branch === 'string' && branch.length > 0 && branch.toUpperCase() !== 'HEAD') candidates.push(branch)
  if (!candidates.includes('main')) candidates.push('main')
  if (!candidates.includes('master')) candidates.push('master')
  return candidates
}

/**
 * Accept the kinds of coordinates people paste into a chat:
 *   owner/repo
 *   https://github.com/owner/repo(.git)
 *   https://github.com/owner/repo/tree/<branch>/<directory...>
 *   https://github.com/owner/repo/blob/<branch>/<directory...>/SKILL.md
 * Returns { owner, repo, branch, directory } (branch '' = try main then master).
 */
export function parseRepoSpec(input) {
  const raw = String(input ?? '').trim()
  if (!raw) throw new TypeError('请填写 GitHub 仓库，例如 owner/repo')
  if (raw.length > 300) throw new TypeError('仓库地址过长')
  let pathPart = raw
  const urlMatch = /^https?:\/\/([^/]+)\/(.+)$/i.exec(raw)
  if (urlMatch) {
    const host = urlMatch[1].toLowerCase()
    if (host !== 'github.com' && host !== 'www.github.com') throw new TypeError('只支持 github.com 的仓库地址')
    pathPart = urlMatch[2]
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    throw new TypeError('只支持 github.com 的仓库地址')
  } else if (/^git@/i.test(raw)) {
    throw new TypeError('请使用 owner/repo 或 https://github.com/owner/repo 链接')
  }
  pathPart = pathPart.replace(/[?#].*$/, '').replace(/\/+$/, '')
  let segments
  try {
    segments = pathPart.split('/').filter((s) => s.length > 0).map(decodeURIComponent)
  } catch {
    throw new TypeError('仓库地址里有无法解码的字符')
  }
  if (segments.length < 2) throw new TypeError('仓库格式应为 owner/repo')
  let owner = segments[0]
  let repo = segments[1]
  if (repo.endsWith('.git')) repo = repo.slice(0, -4)
  let branch = ''
  let directory = ''
  if (segments.length > 2) {
    const kind = segments[2]
    if ((kind === 'tree' || kind === 'blob') && segments.length >= 4) {
      branch = segments[3]
      const rest = segments.slice(4)
      if (kind === 'blob') rest.pop()
      directory = rest.join('/')
    } else {
      throw new TypeError('只支持 owner/repo，或 github.com/owner/repo/tree/<分支>/<目录> 形式的链接')
    }
  }
  if (!isValidGithubOwner(owner) || !isValidGithubRepoName(repo)) throw new TypeError(`无效的仓库地址：${owner}/${repo}`)
  if (!isValidGitBranch(branch)) throw new TypeError(`无效的分支名：${branch}`)
  if (directory && (directory.includes('..') || directory.includes('\\') || directory.startsWith('/'))) {
    throw new TypeError('目录参数无效')
  }
  return { owner, repo, branch, directory }
}

/** GitHub base URL: explicit argument, env override (mirror), or github.com. */
export function githubBaseUrl(baseUrl) {
  if (baseUrl) return String(baseUrl).replace(/\/+$/, '')
  const custom = process.env[GITHUB_BASE_ENV]
  return (custom && custom.trim() ? custom.trim() : 'https://github.com').replace(/\/+$/, '')
}

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

/**
 * Stream one archive into a Buffer with a hard size cap, a timeout and a few
 * retries on transient network failures. Deterministic failures (HTTP status,
 * too large) are thrown immediately.
 */
export async function downloadArchive(url, { maxBytes = MAX_ARCHIVE_BYTES, retries = DOWNLOAD_RETRIES, timeoutMs = DOWNLOAD_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw installError(500, '当前 Node 没有可用的 fetch')
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) await sleep(400 * attempt)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      let response
      try {
        response = await fetchImpl(url, { signal: controller.signal, redirect: 'follow' })
      } catch (error) {
        const timedOut = error?.name === 'AbortError' || error?.name === 'TimeoutError'
        const detail = timedOut ? '超时' : (error?.cause?.code ?? error?.cause?.message ?? error?.message ?? String(error))
        throw Object.assign(new Error(`下载失败：${detail}`), { retryable: true })
      }
      if (!response.ok) {
        if (response.status === 404 || response.status === 401 || response.status === 403 || response.status === 429) {
          const status = response.status === 404 ? 404 : 502
          throw installError(status, `下载失败：GitHub 返回 HTTP ${response.status}（仓库/分支不存在，或仓库未公开）`, 'DOWNLOAD_FAILED')
        }
        throw Object.assign(new Error(`下载失败：GitHub 返回 HTTP ${response.status}`), { retryable: true })
      }
      const reader = response.body?.getReader?.()
      if (!reader) throw Object.assign(new Error('下载失败：响应没有内容'), { retryable: true })
      const chunks = []
      let total = 0
      for (;;) {
        let step
        try {
          step = await reader.read()
        } catch (error) {
          const detail = error?.message ?? String(error)
          throw Object.assign(new Error(`下载失败：${detail}`), { retryable: true })
        }
        if (step.done) break
        const value = Buffer.from(step.value)
        total += value.length
        if (total > maxBytes) {
          throw installError(413, `归档过大：上限 ${Math.round(maxBytes / 1024 / 1024)} MiB`, 'ARCHIVE_TOO_LARGE')
        }
        chunks.push(value)
      }
      return Buffer.concat(chunks)
    } catch (error) {
      if (!error.retryable) throw error
      lastError = error
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError ?? installError(502, '下载失败', 'DOWNLOAD_FAILED')
}

/** Download the archive of owner/repo, trying branch candidates in order. */
export async function fetchRepoArchive({ owner, repo, branch = '', baseUrl, maxBytes = MAX_ARCHIVE_BYTES, fetchImpl, timeoutMs, retries } = {}) {
  validateRepoRef(owner, repo, branch)
  const base = githubBaseUrl(baseUrl)
  let lastError = null
  for (const candidate of branchCandidates(branch)) {
    const encodedBranch = candidate.split('/').map(encodeURIComponent).join('/')
    const url = `${base}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/archive/refs/heads/${encodedBranch}.zip`
    try {
      const buffer = await downloadArchive(url, { maxBytes, fetchImpl, timeoutMs, retries })
      return { buffer, branch: candidate, url }
    } catch (error) {
      lastError = error
      if (error.status === 413) throw error
    }
  }
  throw lastError ?? installError(404, `下载失败：找不到 ${owner}/${repo}`, 'DOWNLOAD_FAILED')
}

// ---------------------------------------------------------------------------
// ZIP reader (store + deflate, CRC32, central directory)
// ---------------------------------------------------------------------------

const SIG_EOCD = 0x06054b50
const SIG_CENTRAL = 0x02014b50
const SIG_LOCAL = 0x04034b50
const FLAG_ENCRYPTED = 0x1
const FLAG_UTF8 = 0x800
const METHOD_STORE = 0
const METHOD_DEFLATE = 8
const S_IFLNK = 0xa000

function findEocd(buffer) {
  const start = Math.max(0, buffer.length - 22 - 65535)
  for (let i = buffer.length - 22; i >= start; i -= 1) {
    if (buffer.readUInt32LE(i) === SIG_EOCD) return i
  }
  return -1
}

function decodeZipName(bytes, utf8) {
  if (utf8) return bytes.toString('utf8')
  return bytes.toString('latin1')
}

/** Parse a ZIP buffer into entries taken from its central directory. */
export function parseZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw installError(400, '不是有效的 ZIP 文件：数据太短', 'ZIP_CORRUPT')
  const eocd = findEocd(buffer)
  if (eocd === -1) throw installError(400, '不是有效的 ZIP 文件：找不到中央目录记录', 'ZIP_CORRUPT')
  const totalEntries = buffer.readUInt16LE(eocd + 10)
  const cdSize = buffer.readUInt32LE(eocd + 12)
  const cdOffset = buffer.readUInt32LE(eocd + 16)
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw installError(400, '暂不支持 ZIP64 归档', 'ZIP_UNSUPPORTED')
  }
  if (cdOffset + cdSize > buffer.length) throw installError(400, '不是有效的 ZIP 文件：中央目录越界', 'ZIP_CORRUPT')
  const entries = []
  let pos = cdOffset
  const end = cdOffset + cdSize
  while (pos + 46 <= end) {
    if (buffer.readUInt32LE(pos) !== SIG_CENTRAL) throw installError(400, '不是有效的 ZIP 文件：中央目录记录损坏', 'ZIP_CORRUPT')
    const flags = buffer.readUInt16LE(pos + 8)
    const method = buffer.readUInt16LE(pos + 10)
    const crc = buffer.readUInt32LE(pos + 16)
    const compressedSize = buffer.readUInt32LE(pos + 20)
    const uncompressedSize = buffer.readUInt32LE(pos + 24)
    const nameLen = buffer.readUInt16LE(pos + 28)
    const extraLen = buffer.readUInt16LE(pos + 30)
    const commentLen = buffer.readUInt16LE(pos + 32)
    const externalAttr = buffer.readUInt32LE(pos + 38)
    const localOffset = buffer.readUInt32LE(pos + 42)
    if (pos + 46 + nameLen + extraLen + commentLen > end) throw installError(400, '不是有效的 ZIP 文件：目录条目越界', 'ZIP_CORRUPT')
    const nameBytes = buffer.subarray(pos + 46, pos + 46 + nameLen)
    entries.push({
      name: decodeZipName(nameBytes, (flags & FLAG_UTF8) !== 0),
      flags,
      method,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      externalAttr,
      localOffset,
    })
    pos += 46 + nameLen + extraLen + commentLen
  }
  for (const entry of entries) {
    const lh = entry.localOffset
    if (lh + 30 > buffer.length || buffer.readUInt32LE(lh) !== SIG_LOCAL) throw installError(400, '不是有效的 ZIP 文件：本地文件头缺失', 'ZIP_CORRUPT')
    const nameLen = buffer.readUInt16LE(lh + 26)
    const extraLen = buffer.readUInt16LE(lh + 28)
    entry.dataOffset = lh + 30 + nameLen + extraLen
    if (entry.dataOffset + entry.compressedSize > buffer.length) throw installError(400, `不是有效的 ZIP 文件：条目数据越界：${entry.name}`, 'ZIP_CORRUPT')
  }
  return entries
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(data) {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function entryIsDir(entry) {
  if (entry.name.endsWith('/') || entry.name.endsWith('\\')) return true
  return ((entry.externalAttr >>> 16) & 0xf000) === 0x4000
}

function entryIsSymlink(entry) {
  return ((entry.externalAttr >>> 16) & 0xf000) === S_IFLNK
}

/** zip-slip guard: relative, no drive letter, no '..' segment, no NUL. */
export function sanitizeEntryPath(rawName) {
  const name = String(rawName ?? '').replace(/\\/g, '/')
  if (name.length === 0 || name.includes('\u0000')) return undefined
  if (name.startsWith('/')) return undefined
  if (/^[A-Za-z]:/.test(name)) return undefined
  for (const part of name.split('/')) if (part === '..') return undefined
  return name
}

function inflateEntry(buffer, entry, remaining) {
  if ((entry.flags & FLAG_ENCRYPTED) !== 0) throw installError(400, `不支持加密的 ZIP 条目：${entry.name}`, 'ZIP_UNSUPPORTED')
  const data = buffer.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize)
  let out
  if (entry.method === METHOD_STORE) {
    out = data
  } else if (entry.method === METHOD_DEFLATE) {
    try {
      out = inflateRawSync(data, { maxOutputLength: Math.max(1, remaining) })
    } catch {
      throw installError(413, `归档解压后过大或条目已损坏：${entry.name}`, 'ARCHIVE_TOO_LARGE')
    }
  } else {
    throw installError(400, `不支持的压缩方式 ${entry.method}：${entry.name}`, 'ZIP_UNSUPPORTED')
  }
  if (out.length > remaining) throw installError(413, `归档解压后过大（上限 ${Math.round(MAX_EXTRACT_BYTES / 1024 / 1024)} MiB）`, 'ARCHIVE_TOO_LARGE')
  if (crc32(out) !== (entry.crc32 >>> 0)) throw installError(400, `ZIP 条目 CRC 校验失败：${entry.name}`, 'ZIP_CORRUPT')
  return out
}

async function extractEntries(buffer, entries, destDir, { maxEntries = MAX_ENTRIES, maxBytes = MAX_EXTRACT_BYTES } = {}) {
  if (entries.length > maxEntries) throw installError(413, `归档条目过多（${entries.length} 条，上限 ${maxEntries}）`, 'ARCHIVE_TOO_LARGE')
  const root = resolve(destDir)
  await mkdir(root, { recursive: true })
  const skipped = []
  let total = 0
  for (const entry of entries) {
    const safe = sanitizeEntryPath(entry.name)
    if (safe === undefined) {
      skipped.push({ name: entry.name, reason: 'unsafe-path' })
      continue
    }
    if (entryIsSymlink(entry)) {
      skipped.push({ name: entry.name, reason: 'symlink' })
      continue
    }
    const target = resolve(root, safe)
    if (target !== root && !target.startsWith(root + sep)) {
      skipped.push({ name: entry.name, reason: 'unsafe-path' })
      continue
    }
    if (entryIsDir(entry)) {
      await mkdir(target, { recursive: true })
      continue
    }
    if (entry.uncompressedSize > maxBytes - total) throw installError(413, `归档解压后过大（上限 ${Math.round(maxBytes / 1024 / 1024)} MiB）`, 'ARCHIVE_TOO_LARGE')
    const out = inflateEntry(buffer, entry, maxBytes - total)
    total += out.length
    if (total > maxBytes) throw installError(413, `归档解压后过大（上限 ${Math.round(maxBytes / 1024 / 1024)} MiB）`, 'ARCHIVE_TOO_LARGE')
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, out)
  }
  return { extracted: entries.length - skipped.length, skipped }
}

// ---------------------------------------------------------------------------
// discovery inside an extracted archive
// ---------------------------------------------------------------------------

/** GitHub archives wrap everything in one `<repo>-<branch>/` directory. */
function wrapperFromEntries(entries) {
  if (entries.length === 0) return undefined
  const names = entries.map((e) => sanitizeEntryPath(e.name)).filter(Boolean).map((n) => n.replace(/\/+$/, ''))
  if (names.length === 0) return undefined
  const first = names[0].split('/')[0]
  if (!first) return undefined
  if (names.some((n) => n !== first && !n.startsWith(`${first}/`))) return undefined
  return names.some((n) => n.includes('/')) ? first : undefined
}

async function findSkillDirs(current, results = [], depth = 0) {
  if (depth > 10) return results
  if (await pathExists(join(current, 'SKILL.md'))) {
    results.push(current)
    return results
  }
  let dirents
  try {
    dirents = await readdir(current, { withFileTypes: true })
  } catch {
    return results
  }
  dirents.sort((a, b) => a.name.localeCompare(b.name))
  for (const dirent of dirents) {
    if (!dirent.isDirectory() || dirent.name.startsWith('.') || SKIP_DIRS.has(dirent.name)) continue
    await findSkillDirs(join(current, dirent.name), results, depth + 1)
  }
  return results
}

async function collectBundles(scanRoot) {
  const dirs = await findSkillDirs(scanRoot)
  const list = []
  for (const dir of dirs) {
    const rel = dir.slice(scanRoot.length).replace(/\\/g, '/').replace(/^\/+/, '')
    let parsed = { ok: false }
    try {
      parsed = parseFrontmatter(await readFile(join(dir, 'SKILL.md'), 'utf8'))
    } catch {
      parsed = { ok: false }
    }
    const name = parsed.ok ? String(parsed.attrs.name ?? '').trim() : ''
    const description = parsed.ok ? String(parsed.attrs.description ?? '').trim() : ''
    let reason = null
    if (!parsed.ok) reason = 'SKILL.md 没有有效的 YAML frontmatter'
    else if (!NAME_RE.test(name)) reason = 'frontmatter 缺少合法的 name（小写 kebab-case）'
    else if (!description) reason = 'frontmatter 缺少 description'
    list.push({
      directory: rel,
      name: name || rel.split('/').pop() || '',
      description,
      valid: reason === null,
      reason,
    })
  }
  list.sort((a, b) => a.directory.localeCompare(b.directory))
  return list
}

async function withArchive(buffer, options, fn) {
  const entries = parseZip(buffer)
  if (entries.length > (options.maxEntries ?? MAX_ENTRIES)) {
    throw installError(413, `归档条目过多（${entries.length} 条，上限 ${options.maxEntries ?? MAX_ENTRIES}）`, 'ARCHIVE_TOO_LARGE')
  }
  const temp = await mkdtemp(join(tmpdir(), 'dsh-skill-map-install-'))
  try {
    const extraction = await extractEntries(buffer, entries, temp, options)
    const wrapper = wrapperFromEntries(entries)
    const scanRoot = wrapper ? resolve(temp, wrapper) : resolve(temp)
    const result = await fn(scanRoot)
    return { ...result, skippedEntries: extraction.skipped }
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * List every directory bundle found in an archive.
 * @returns {{skills: Array<{key, directory, name, description, valid, reason}>}}
 */
export async function discoverArchive(buffer, { owner = '', repo = '', ...options } = {}) {
  return withArchive(buffer, options, async (scanRoot) => {
    const all = await collectBundles(scanRoot)
    return {
      skills: all.map((item) => ({
        key: `${owner}/${repo}:${item.directory || '.'}`,
        directory: item.directory,
        name: item.name,
        description: item.description,
        valid: item.valid,
        reason: item.reason,
      })),
    }
  })
}

/**
 * Install directory-bundle skills from an archive buffer into destRoot.
 *
 * - kind 'github' with `directory`: install that bundle (or every bundle below
 *   that directory); without `directory`, only works when the repo has exactly
 *   one valid skill.
 * - kind 'zip': install every valid bundle in the archive.
 * - Same-name destinations are reported in `conflicts` and never overwritten.
 *
 * @returns {Promise<{installed: Array<{name,description,directory,path,skillPath}>, conflicts: Array<{name,directory,reason}>, skipped: Array<{name,directory,reason}>, skippedEntries: Array<{name,reason}>}>}
 */
export async function installArchive(buffer, { kind = 'zip', owner = '', repo = '', branch = '', directory = '', zipFileName = '', destRoot, ...options } = {}) {
  if (typeof destRoot !== 'string' || !destRoot.trim()) throw new TypeError('缺少安装目标目录')
  const root = resolve(destRoot)
  const installed = []
  const conflicts = []
  const skipped = []
  const result = await withArchive(buffer, options, async (scanRoot) => {
    const all = await collectBundles(scanRoot)
    let candidates = all
    if (directory) {
      const scope = String(directory).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      candidates = all.filter((item) => item.directory === scope || item.directory.startsWith(`${scope}/`))
      if (candidates.length === 0) throw installError(404, `仓库里找不到技能目录「${scope}」`, 'SKILL_NOT_FOUND')
    } else if (kind === 'github') {
      const valid = all.filter((item) => item.valid)
      if (valid.length === 0) throw installError(404, '仓库里没有找到可安装的技能（需要含有效 SKILL.md 的目录）', 'SKILL_NOT_FOUND')
      if (valid.length > 1) throw installError(400, `仓库里有 ${valid.length} 个技能，请指定要安装的目录`, 'AMBIGUOUS_SKILL')
      candidates = valid
    }
    // A zip with nothing installable is a user-facing error rather than a silent success.
    if (kind === 'zip' && all.every((item) => !item.valid) && conflicts.length === 0) {
      throw installError(400, 'ZIP 中没有找到可安装的技能（需要含有效 SKILL.md 的目录）', 'NO_SKILLS_IN_ARCHIVE')
    }
    for (const item of candidates) {
      if (!item.valid) {
        skipped.push({ name: item.name, directory: item.directory, reason: item.reason })
        continue
      }
      const dest = join(root, item.name)
      if ((await pathExists(dest)) || (await pathExists(`${dest}.md`))) {
        conflicts.push({ name: item.name, directory: item.directory, reason: '目标里已有同名技能，未覆盖' })
        continue
      }
      await mkdir(root, { recursive: true })
      const sourceDir = item.directory === '' ? scanRoot : join(scanRoot, ...item.directory.split('/'))
      try {
        await cp(sourceDir, dest, { recursive: true, force: false, errorOnExist: true })
      } catch (error) {
        await rm(dest, { recursive: true, force: true }).catch(() => {})
        throw error
      }
      installed.push({
        name: item.name,
        description: item.description,
        directory: item.directory,
        path: dest,
        skillPath: join(dest, 'SKILL.md'),
      })
    }
    return {}
  })
  return { installed, conflicts, skipped, skippedEntries: result.skippedEntries }
}
