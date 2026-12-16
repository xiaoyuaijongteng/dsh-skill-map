/**
 * Persistent data layer for dsh-skill-map (Phase 1, v0.3.0).
 *
 * Everything lives under one plugin-owned directory:
 *   <DSH_HOME>/plugin-data/dsh-skill-map/
 *     cache.json      per-skill tags / summary / origin / hashes (schema v1)
 *     settings.json   user defaults (e.g. install destination)
 *     backups/        <sha1(key)[:20]>/<timestamp>-<op>.md + index.json, rolling 20
 *
 * `DSH_HOME` falls back to ~/.dsh; DSH_SKILL_MAP_DATA_DIR overrides the whole
 * data directory (tests and advanced setups). Zero dependencies, Node-only.
 */
import { createHash } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { TAG_CATEGORIES, inferTags } from './tags.js'

export const CACHE_SCHEMA_VERSION = 1
export const SETTINGS_SCHEMA_VERSION = 1
export const BACKUP_KEEP = 20
export const DATA_SUBDIR = ['plugin-data', 'dsh-skill-map']
export const DATA_DIR_ENV = 'DSH_SKILL_MAP_DATA_DIR'
export const CACHE_FILE = 'cache.json'
export const SETTINGS_FILE = 'settings.json'
export const BACKUPS_DIR = 'backups'
/** Upper bound for a saved summary text (characters). */
export const MAX_SUMMARY_CHARS = 20000

/** Hex sha256 of a string or Buffer. */
export function sha256Hex(content) {
  return createHash('sha256').update(content).digest('hex')
}

/** Forward-slash absolute path used inside cache keys (portable across OS). */
export function normalizeKeyPath(path) {
  return resolve(path).replace(/\\/g, '/')
}

/** Resolve this plugin's data directory. */
export function resolveDataDir({ dshHome, dataDir } = {}) {
  if (dataDir) return resolve(dataDir)
  const override = process.env[DATA_DIR_ENV]
  if (override && override.trim()) return resolve(override)
  const home = dshHome ?? process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(resolve(home), ...DATA_SUBDIR)
}

/** Stable identity of one skill file: absolute path + declared name. */
export function skillKey(skill) {
  const name = skill.name ?? skill.displayName ?? ''
  return `${normalizeKeyPath(skill.path)}::${name}`
}

// ---------------------------------------------------------------------------
// cache.json
// ---------------------------------------------------------------------------

export function freshCache() {
  return { version: CACHE_SCHEMA_VERSION, updatedAt: null, entries: {} }
}

/** Load cache.json; missing / unreadable / wrong-schema files yield a fresh cache. */
export async function loadCache(options = {}) {
  const dir = resolveDataDir(options)
  try {
    const parsed = JSON.parse(await readFile(join(dir, CACHE_FILE), 'utf8'))
    if (parsed && parsed.version === CACHE_SCHEMA_VERSION && parsed.entries && typeof parsed.entries === 'object') {
      return { version: CACHE_SCHEMA_VERSION, updatedAt: parsed.updatedAt ?? null, entries: parsed.entries }
    }
  } catch {
    // absent or corrupt: rebuild from scratch on the next save
  }
  return freshCache()
}

export async function saveCache(cache, options = {}) {
  const dir = resolveDataDir(options)
  await mkdir(dir, { recursive: true })
  await writeJsonAtomic(join(dir, CACHE_FILE), {
    version: CACHE_SCHEMA_VERSION,
    updatedAt: cache.updatedAt ?? new Date().toISOString(),
    entries: cache.entries ?? {},
  })
}

async function writabilityOf(skillPath, memo) {
  const cacheKey = normalizeKeyPath(skillPath)
  if (memo.has(cacheKey)) return memo.get(cacheKey)
  let value = 'readonly'
  try {
    await access(skillPath, constants.W_OK)
    value = 'writable'
  } catch {
    // missing or read-only: keep readonly
  }
  memo.set(cacheKey, value)
  return value
}

/**
 * Build one cache entry from a scanned skill plus the previous entry (if any).
 * - tags.auto  : re-inferred from current text every time
 * - tags.manual: kept while the content hash is unchanged, cleared when it changes
 * - summary    : kept, marked 'stale' when its sourceHash no longer matches
 * - origin     : upstream repository provenance; preserved (Phase 4 installs set it)
 */
export function mergeEntry(previous, skill, { writability = 'readonly', now = new Date().toISOString() } = {}) {
  const sha = skill.sha256 ?? null
  const contentChanged = !previous || previous.sha256 !== sha
  const previousManual = Array.isArray(previous?.tags?.manual) ? previous.tags.manual : []
  const manual = contentChanged ? [] : [...previousManual]
  const auto = inferTags({
    name: skill.name,
    displayName: skill.displayName,
    description: skill.description,
    whenToUse: skill.whenToUse,
  })
  let summary = previous?.summary ?? null
  if (summary) summary = { ...summary, state: summary.sourceHash === sha ? 'ready' : 'stale' }

  return {
    key: skillKey(skill),
    path: skill.path,
    name: skill.name ?? null,
    displayName: skill.displayName ?? null,
    rank: skill.rank ?? null,
    status: skill.status ?? null,
    sha256: sha,
    mtimeMs: skill.mtimeMs ?? null,
    size: skill.size ?? null,
    tags: { auto, manual },
    summary,
    origin: previous?.origin ?? null,
    writability,
    firstSeenAt: previous?.firstSeenAt ?? now,
    lastSeenAt: now,
  }
}

/** Merge a whole scan report into a cache object (no disk writes). */
export async function mergeReport(cache, report, { now = new Date() } = {}) {
  const base = cache && cache.version === CACHE_SCHEMA_VERSION && cache.entries ? cache : freshCache()
  const entries = { ...base.entries }
  const nowIso = now.toISOString()
  const memo = new Map()
  const all = [
    ...(report?.active ?? []),
    ...(report?.shadowed ?? []),
    ...(report?.invalid ?? []),
    ...(report?.disabled ?? []),
  ]
  for (const skill of all) {
    if (!skill?.path) continue
    const key = skillKey(skill)
    const writability = await writabilityOf(skill.path, memo)
    entries[key] = mergeEntry(entries[key], skill, { writability, now: nowIso })
  }
  return { version: CACHE_SCHEMA_VERSION, updatedAt: nowIso, entries }
}

/** Load → merge → save. */
export async function syncCache({ report, now = new Date(), ...options } = {}) {
  const previous = await loadCache(options)
  const next = await mergeReport(previous, report, { now })
  await saveCache(next, options)
  return next
}

// ---------------------------------------------------------------------------
// Phase 2 edits: manual tags and summary text. Callers serialize these
// read-modify-write cycles (the plugin's `serialize()` queue) so they cannot
// interleave with a background syncCache.
// ---------------------------------------------------------------------------

/**
 * Validate a manual tag selection against the fixed vocabulary.
 * Order is kept, duplicates are dropped, unknown names are rejected.
 */
export function validateManualTags(tags) {
  if (!Array.isArray(tags)) throw new TypeError('tags must be an array of tag names')
  if (tags.length > TAG_CATEGORIES.length) throw new TypeError('too many tags')
  const result = []
  for (const tag of tags) {
    if (typeof tag !== 'string' || !TAG_CATEGORIES.includes(tag)) {
      throw new TypeError(`unknown tag: ${String(tag)}`)
    }
    if (!result.includes(tag)) result.push(tag)
  }
  return result
}

function entryOrThrow(cache, key) {
  if (typeof key !== 'string' || !key) throw new TypeError('key must be a non-empty string')
  const entry = cache.entries?.[key]
  if (!entry) {
    const error = new Error('unknown skill key')
    error.code = 'SKILL_NOT_FOUND'
    throw error
  }
  return entry
}

/** Replace the manual tag selection for one cached skill; `[]` falls back to auto tags. */
export async function setManualTags(key, tags, options = {}) {
  const manual = validateManualTags(tags)
  const cache = await loadCache(options)
  const entry = entryOrThrow(cache, key)
  const auto = Array.isArray(entry.tags?.auto) ? entry.tags.auto : []
  entry.tags = { auto, manual }
  cache.updatedAt = new Date().toISOString()
  await saveCache(cache, options)
  return entry.tags
}

/**
 * Store a user-edited (or user-accepted) summary. It is anchored to the skill's
 * current content hash, so a later SKILL.md change marks it stale via mergeEntry.
 */
export async function saveSummaryText(key, text, options = {}) {
  if (typeof key !== 'string' || !key) throw new TypeError('key must be a non-empty string')
  if (typeof text !== 'string') throw new TypeError('summary text must be a string')
  const trimmed = text.trim()
  if (!trimmed) throw new TypeError('summary text must not be empty')
  if (trimmed.length > MAX_SUMMARY_CHARS) throw new TypeError(`summary text exceeds ${MAX_SUMMARY_CHARS} characters`)
  const cache = await loadCache(options)
  const entry = entryOrThrow(cache, key)
  const previous = entry.summary ?? null
  entry.summary = {
    text: trimmed,
    sourceHash: entry.sha256 ?? null,
    model: previous?.model ?? null,
    updatedAt: new Date().toISOString(),
    state: 'ready',
  }
  cache.updatedAt = entry.summary.updatedAt
  await saveCache(cache, options)
  return entry.summary
}

/** Remove the stored summary for one skill. */
export async function clearSummary(key, options = {}) {
  const cache = await loadCache(options)
  const entry = entryOrThrow(cache, key)
  entry.summary = null
  cache.updatedAt = new Date().toISOString()
  await saveCache(cache, options)
  return null
}

// ---------------------------------------------------------------------------
// backups/
// ---------------------------------------------------------------------------

/** Short, filename-safe directory name for a skill key. */
export function backupDirName(key) {
  return createHash('sha1').update(key).digest('hex').slice(0, 20)
}

export function backupDirectory({ dataDir, dshHome, key }) {
  return join(resolveDataDir({ dataDir, dshHome }), BACKUPS_DIR, backupDirName(key))
}

async function readBackupIndex(dir) {
  try {
    const parsed = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'))
    if (Array.isArray(parsed?.items)) return parsed.items
    if (Array.isArray(parsed)) return parsed
  } catch {
    // missing or corrupt index
  }
  return []
}

async function writeBackupIndex(dir, items) {
  await writeJsonAtomic(join(dir, 'index.json'), { version: 1, items })
}

/**
 * Snapshots for one skill, newest first. Entries whose file vanished are skipped.
 * @returns {Promise<Array<{id:string,file:string,op:string,createdAt:string,sha256:string,size:number,name:string|null}>>}
 */
export async function listBackups({ dataDir, dshHome, key } = {}) {
  const dir = backupDirectory({ dataDir, dshHome, key })
  const items = await readBackupIndex(dir)
  const alive = []
  for (const item of items) {
    if (!item || typeof item.file !== 'string') continue
    try {
      await access(join(dir, item.file))
      alive.push(item)
    } catch {
      // file was removed outside the plugin
    }
  }
  // Newest first. Ties keep index order (the index unshifts each new snapshot).
  alive.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
  return alive
}

/**
 * Store a snapshot of `content` before it is modified, then prune to BACKUP_KEEP.
 * @param {{dataDir?:string, dshHome?:string, key:string, content:string, op?:string,
 *          name?:string|null, now?:Date}} options
 */
export async function createBackup({ dataDir, dshHome, key, content, op = 'edit', name = null, now = new Date() } = {}) {
  if (typeof key !== 'string' || !key) throw new TypeError('createBackup requires a skill key')
  if (typeof content !== 'string') throw new TypeError('createBackup requires the current file content')
  const dir = backupDirectory({ dataDir, dshHome, key })
  await mkdir(dir, { recursive: true })

  const safeOp = String(op).replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'edit'
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  let file = `${stamp}-${safeOp}.md`
  let counter = 1
  while (existsSync(join(dir, file))) {
    counter += 1
    file = `${stamp}-${safeOp}-${counter}.md`
  }
  await writeFile(join(dir, file), content, 'utf8')

  const createdAt = now.toISOString()
  const item = {
    id: `${stamp}-${safeOp}${counter > 1 ? `-${counter}` : ''}`,
    file,
    op: safeOp,
    createdAt,
    sha256: sha256Hex(content),
    size: Buffer.byteLength(content, 'utf8'),
    name: name ?? null,
  }

  const items = await readBackupIndex(dir)
  items.unshift(item)
  while (items.length > BACKUP_KEEP) {
    const evicted = items.pop()
    if (evicted && typeof evicted.file === 'string' && /^[A-Za-z0-9._-]+\.md$/.test(evicted.file)) {
      await rm(join(dir, evicted.file), { force: true }).catch(() => {})
    }
  }
  await writeBackupIndex(dir, items)
  return item
}

/** Read one snapshot listed in the index; rejects names outside the index. */
export async function readBackup({ dataDir, dshHome, key, file } = {}) {
  if (typeof file !== 'string' || !/^[A-Za-z0-9._-]+\.md$/.test(file)) throw new Error('invalid backup file name')
  const dir = backupDirectory({ dataDir, dshHome, key })
  const items = await readBackupIndex(dir)
  if (!items.some((item) => item?.file === file)) throw new Error('backup entry not found')
  return readFile(join(dir, file), 'utf8')
}

// ---------------------------------------------------------------------------
// settings.json
// ---------------------------------------------------------------------------

export function defaultSettings() {
  return { version: SETTINGS_SCHEMA_VERSION, defaultTarget: 'user-dsh' }
}

export async function loadSettings(options = {}) {
  const dir = resolveDataDir(options)
  try {
    const parsed = JSON.parse(await readFile(join(dir, SETTINGS_FILE), 'utf8'))
    if (parsed && parsed.version === SETTINGS_SCHEMA_VERSION) {
      return { ...defaultSettings(), ...parsed, version: SETTINGS_SCHEMA_VERSION }
    }
  } catch {
    // missing or corrupt: defaults
  }
  return defaultSettings()
}

export async function saveSettings(settings, options = {}) {
  const dir = resolveDataDir(options)
  await mkdir(dir, { recursive: true })
  const next = { ...defaultSettings(), ...settings, version: SETTINGS_SCHEMA_VERSION }
  await writeJsonAtomic(join(dir, SETTINGS_FILE), next)
  return next
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

async function writeJsonAtomic(target, value) {
  const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
    try {
      await rename(tmp, target)
    } catch {
      await rm(target, { force: true })
      await rename(tmp, target)
    }
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}
