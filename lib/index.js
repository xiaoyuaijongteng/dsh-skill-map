/**
 * @deepseek-ai/dsh-skill-map
 *
 * Registers one model-facing tool, `skill_map`, that lists every skill found on
 * disk grouped by discovery root, with the priority rank that decides name
 * collisions, plus the files that discovery silently drops.
 *
 * v0.3.0 (Phase 1 — data layer): every inventory request also refreshes the
 * plugin's cache (`<DSH_HOME>/plugin-data/dsh-skill-map/cache.json`) with rule
 * tags, summary state, provenance and writability, and a lazy detail route
 * serves one skill's frontmatter + body for the UI.
 *
 * v0.3.1 (Phase 2 — detail panel): manual tags and a hand-editable summary are
 * stored in the same cache; a compact "精简版" can be generated on demand with
 * the profile's default model and is anchored to the skill's content hash.
 *
 * v0.4.0 (Phase 3 — editing & rollback): the detail panel can edit a skill's
 * SKILL.md (description, whenToUse, invocation flags, body). Every save
 * snapshots the previous content into the backup store first, writes through a
 * temp file + rename, and refuses stale writes (sha256 mismatch -> 409). The
 * history list, a line diff and restore live in the same routes.
 *
 * v0.5.0 (Phase 4 — installer): GitHub repositories / ZIP archives can be
 * browsed for skill bundles and installed into a skill root. Same-name
 * destinations are never overwritten; installed skills get an `origin` record
 * in the cache and the chosen destination is remembered as the default.
 *
 * Dependency-free on purpose: the ToolDefinition below is hand-written, and its
 * two raw JSON Schemas are the exact output of
 * `parameterSchemaSpecToJsonSchema` / `valueSchemaSpecToJsonSchema` from
 * @deepseek-ai/dsh-tools (see scripts/compile-schema.mjs), so no @deepseek-ai
 * package has to resolve from this plugin's install location.
 */
import { collect, parseFrontmatter, renderMarkdown } from './scan.js'
import { buildEditedSkill, normalizeEdit, writeSkillFileAtomic } from './edit.js'
import { peersPayload } from './peers.js'
import {
  MAX_ARCHIVE_BYTES,
  MAX_ENTRIES,
  MAX_EXTRACT_BYTES,
  MAX_UPLOAD_ZIP_BYTES,
  discoverArchive,
  fetchRepoArchive,
  installArchive,
  isValidGitBranch,
  parseRepoSpec,
} from './install.js'
import {
  MAX_SUMMARY_CHARS,
  clearSummary,
  createBackup,
  listBackups,
  loadCache,
  loadSettings,
  mergeReport,
  readBackup,
  resolveDataDir,
  saveCache,
  saveSettings,
  saveSummaryText,
  setManualTags,
  sha256Hex,
  skillKey,
  syncCache,
} from './store.js'
import { constants } from 'node:fs'
import { access, lstat, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'

/** Cordis plugin name; must match the `id` in cordis.patch.yml. */
export const name = 'skill-map'

/** The tool registry is the only service this plugin touches. */
export const inject = ['tools']

const PARAMETERS = {
  type: 'object',
  properties: {
    cwd: {
      type: 'string',
      description:
        'Workspace path used to resolve the project roots. Defaults to the process working directory.',
    },
    customDirs: {
      type: 'array',
      description:
        'Extra skill roots treated as rank 300 (custom), same semantics as dsh-skill-filesystem customSkillDirs.',
      items: { type: 'string' },
    },
    format: {
      type: 'string',
      description: 'markdown (default) for a readable table, json for machine-readable output.',
      enum: ['markdown', 'json'],
    },
  },
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string' },
  },
  required: ['text'],
}

const DESCRIPTION = [
  'List every skill on disk, grouped by discovery root and priority rank',
  '(rank 100 <project>/.dsh/skills > 200 <project>/.agents/skills > 300 customDirs > 400 <dshHome>/skills > 500 <agentsHome>/skills).',
  'Reports which duplicate wins a name collision and which files discovery drops, so use it when the user asks where a skill lives,',
  'why a skill is missing from the catalog, which copy takes priority, or to audit skills across a workspace and the user home.',
  'Always pass `cwd` = the workspace path from the runtime context: the default is the server process directory, which is often not the workspace.',
].join(' ')

/** Routes the browser half (lib/client.js) reads and writes. All require an authenticated peer. */
export const CATALOG_ROUTE = '/skill-map/catalog.json'
export const DETAIL_ROUTE = '/skill-map/skill'
export const TAGS_ROUTE = '/skill-map/tags'
export const SUMMARY_ROUTE = '/skill-map/summary'
export const GENERATE_ROUTE = '/skill-map/summary/generate'
export const SAVE_ROUTE = '/skill-map/skill/save'
export const HISTORY_ROUTE = '/skill-map/skill/history'
export const RESTORE_ROUTE = '/skill-map/skill/restore'
export const INSTALL_OPTIONS_ROUTE = '/skill-map/install/options'
export const INSTALL_PREVIEW_ROUTE = '/skill-map/install/preview'
export const INSTALL_ROUTE = '/skill-map/install'

const CSRF_HEADER = 'x-dsh-skill-map'
const MAX_BODY_BYTES = 48 * 1024
/** Base64 expands the uploaded ZIP bytes by 4/3; everything else is small JSON. */
const MAX_INSTALL_BODY_BYTES = Math.ceil((MAX_UPLOAD_ZIP_BYTES * 4) / 3) + 64 * 1024
const GENERATION_TIMEOUT_MS = 120000
const GENERATION_MAX_TOKENS = 1024
const GENERATION_SOURCE_LIMIT = 24000

const SUMMARY_SYSTEM_PROMPT = [
  '你是 DeepSeek Harness 的技能说明助手。用户给你一个技能（SKILL.md）的原文，请写一份精简版，帮用户在不打开原文的情况下快速判断这个技能做什么、什么时候用。',
  '要求：',
  '1. 第一句用不超过 60 个字说明这个技能的用途（它能帮用户解决什么问题）。',
  '2. 然后列最多 5 条要点：触发场景、关键步骤或原则、重要限制条件。',
  '3. 保留命令、路径、工具名等关键标识，不要编造原文没有的内容；原文过长而被截断时，只概括可见部分。',
  '4. 用简体中文、简明 Markdown（短句 + 无序列表），总长度约 400 个汉字，最多 700 个字。',
  '5. 直接输出精简版正文，不要任何开场白、结尾或“以下是精简版”之类的话。',
].join('\n')

/** Serialize cache read-modify-write cycles inside this plugin instance. */
let cacheChain = Promise.resolve()
function serialize(task) {
  const run = cacheChain.then(task, task)
  cacheChain = run.then(
    () => {},
    () => {},
  )
  return run
}

/** Compact payload for the panel: the report minus the fields the UI never shows. */
function payload(report, cache, cacheError = null) {
  const entries = cache?.entries ?? {}
  const trim = (skill) => {
    const entry = entries[skillKey(skill)] ?? null
    return {
      key: skillKey(skill),
      name: skill.name,
      displayName: skill.displayName,
      kind: skill.kind,
      status: skill.status,
      rank: skill.rank,
      source: skill.source,
      path: skill.path,
      description: skill.description,
      reason: skill.reason,
      notes: skill.notes ?? [],
      whenToUse: skill.whenToUse ?? null,
      modelInvocable: skill.modelInvocable ?? true,
      userInvocable: skill.userInvocable ?? true,
      winner: skill.winner ?? null,
      sha256: skill.sha256 ?? null,
      mtimeMs: skill.mtimeMs ?? null,
      size: skill.size ?? null,
      tags: entry?.tags ?? null,
      summary: entry?.summary ?? null,
      origin: entry?.origin ?? null,
      writability: entry?.writability ?? null,
    }
  }
  return {
    generatedAt: new Date().toISOString(),
    dataDir: resolveDataDir(),
    cacheError: cacheError ?? null,
    cwd: report.cwd,
    projectRoot: report.projectRoot,
    dshHome: report.dshHome,
    agentsHome: report.agentsHome,
    peers: peersPayload({ dshHome: report.dshHome }),
    totals: report.totals,
    roots: report.roots.map((root) => ({
      rank: root.rank,
      source: root.source,
      path: root.path,
      exists: root.exists,
      skills: root.skills.map(trim),
    })),
  }
}

/** Scan + refresh the cache. A cache write failure never breaks the inventory. */
async function inventory(options = {}) {
  const report = await collect({ cwd: process.cwd(), ...options })
  let cache = null
  let cacheError = null
  try {
    cache = await serialize(() => syncCache({ report }))
  } catch (error) {
    cacheError = String((error && error.message) || error)
    try {
      const previous = await loadCache()
      cache = await mergeReport(previous, report)
    } catch {
      cache = null
    }
  }
  return { report, cache, cacheError }
}

function sendJson(res, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    ...extraHeaders,
  })
  res.end(body)
}

/**
 * Node HTTP handler for CATALOG_ROUTE: always fresh, never cached, GET/HEAD only.
 * @param req - incoming request.
 * @param res - server response; this handler owns its whole lifecycle.
 */
async function serveCatalog(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: `method ${req.method} not allowed` }))
    return
  }
  try {
    const { report, cache, cacheError } = await inventory()
    const body = JSON.stringify(payload(report, cache, cacheError))
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(body),
    })
    res.end(req.method === 'HEAD' ? undefined : body)
  } catch (error) {
    const message = String((error && error.message) || error)
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: message }))
  }
}

/**
 * Lazy detail handler: GET /skill-map/skill?path=<absolute SKILL.md path>.
 * Only paths present in the current inventory are readable (no traversal).
 */
async function serveDetail(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: `method ${req.method} not allowed` }))
    return
  }
  try {
    let query
    try {
      query = new URL(req.url ?? '/', 'http://localhost').searchParams
    } catch {
      sendJson(res, 400, { error: 'bad request url' })
      return
    }
    const requested = query.get('path')
    if (!requested) {
      sendJson(res, 400, { error: 'missing path query parameter' })
      return
    }
    const target = resolve(requested)
    const report = await collect({ cwd: process.cwd() })
    const all = [...report.active, ...report.shadowed, ...report.invalid, ...report.disabled]
    const found = all.find((skill) => resolve(skill.path) === target)
    if (!found) {
      sendJson(res, 404, { error: 'skill not found in the current inventory' })
      return
    }

    const raw = await readFile(found.path)
    const text = raw.toString('utf8')
    const front = parseFrontmatter(text)
    const cache = await loadCache()
    const entry = cache.entries[skillKey(found)] ?? null
    const value = {
      ok: true,
      path: found.path,
      frontmatter: front.ok ? front.attrs : null,
      body: front.ok ? front.body : text,
      raw: text,
      meta: {
        name: found.name,
        displayName: found.displayName,
        kind: found.kind,
        status: found.status,
        rank: found.rank,
        source: found.source,
        description: found.description,
        reason: found.reason,
        whenToUse: found.whenToUse ?? null,
        modelInvocable: found.modelInvocable ?? true,
        userInvocable: found.userInvocable ?? true,
        winner: found.winner ?? null,
        sha256: sha256Hex(raw),
        mtimeMs: found.mtimeMs ?? null,
        size: raw.byteLength,
        tags: entry?.tags ?? null,
        summary: entry?.summary ?? null,
        origin: entry?.origin ?? null,
        writability: entry?.writability ?? null,
      },
    }
    const body = JSON.stringify(value)
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(body),
    })
    res.end(req.method === 'HEAD' ? undefined : body)
  } catch (error) {
    const message = String((error && error.message) || error)
    sendJson(res, 500, { error: message })
  }
}

function errorMessage(error) {
  return String((error && error.message) || error)
}

function errorStatus(error) {
  if (error && typeof error.status === 'number') return error.status
  if (error instanceof TypeError) return 400
  if (error && error.code === 'SKILL_NOT_FOUND') return 404
  return 500
}

/**
 * Gate for the three POST routes: a custom header cannot be sent cross-origin
 * without a CORS preflight (which this server never answers), and the fetch
 * metadata / origin checks add a second layer. Authentication is handled by
 * the Web server (`auth: 'required'`).
 */
function writeGuard(req) {
  if (req.method !== 'POST') {
    return { status: 405, headers: { allow: 'POST' }, error: `method ${req.method} not allowed` }
  }
  const headers = req.headers ?? {}
  if (headers[CSRF_HEADER] !== '1') {
    return { status: 403, error: `missing ${CSRF_HEADER} header` }
  }
  const site = headers['sec-fetch-site']
  if (typeof site === 'string' && site && site !== 'same-origin' && site !== 'none') {
    return { status: 403, error: 'cross-site writes are not allowed' }
  }
  const origin = headers.origin
  if (typeof origin === 'string' && origin) {
    let originHost = null
    try {
      originHost = new URL(origin).host
    } catch {
      originHost = null
    }
    if (!originHost || originHost !== headers.host) {
      return { status: 403, error: 'origin does not match host' }
    }
  }
  return null
}

/** Read a JSON object body with a hard size cap. Rejects 413 / 400 with `status`. */
function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let total = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      rejectPromise(error)
    }
    req.on('data', (chunk) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buffer.length
      if (total > limit) {
        fail(Object.assign(new Error('request body too large'), { status: 413 }))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text.trim()) {
        resolvePromise({})
        return
      }
      try {
        const value = JSON.parse(text)
        if (value === null || typeof value !== 'object' || Array.isArray(value)) {
          rejectPromise(Object.assign(new Error('request body must be a JSON object'), { status: 400 }))
          return
        }
        resolvePromise(value)
      } catch {
        rejectPromise(Object.assign(new Error('request body is not valid JSON'), { status: 400 }))
      }
    })
    req.on('error', (error) => fail(Object.assign(error, { status: 400 })))
  })
}

/** POST /skill-map/tags — { key, tags: string[] } replaces the manual tag selection. */
async function serveTags(req, res) {
  const blocked = writeGuard(req)
  if (blocked) {
    sendJson(res, blocked.status, { error: blocked.error }, blocked.headers ?? {})
    return
  }
  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
    return
  }
  try {
    const key = typeof body.key === 'string' ? body.key : ''
    if (!key) {
      sendJson(res, 400, { error: 'key is required' })
      return
    }
    if (!Array.isArray(body.tags)) {
      sendJson(res, 400, { error: 'tags must be an array' })
      return
    }
    const { cache } = await inventory()
    if (!cache?.entries?.[key]) {
      sendJson(res, 404, { error: 'unknown skill key; refresh the inventory first' })
      return
    }
    const tags = await serialize(() => setManualTags(key, body.tags))
    sendJson(res, 200, { ok: true, key, tags })
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
  }
}

/** POST /skill-map/summary — { key, text } saves, { key, clear: true } removes. */
async function serveSummary(req, res) {
  const blocked = writeGuard(req)
  if (blocked) {
    sendJson(res, blocked.status, { error: blocked.error }, blocked.headers ?? {})
    return
  }
  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
    return
  }
  try {
    const key = typeof body.key === 'string' ? body.key : ''
    if (!key) {
      sendJson(res, 400, { error: 'key is required' })
      return
    }
    const { cache } = await inventory()
    if (!cache?.entries?.[key]) {
      sendJson(res, 404, { error: 'unknown skill key; refresh the inventory first' })
      return
    }
    if (body.clear === true) {
      await serialize(() => clearSummary(key))
      sendJson(res, 200, { ok: true, key, summary: null })
      return
    }
    if (typeof body.text !== 'string' || !body.text.trim()) {
      sendJson(res, 400, { error: 'summary text is required' })
      return
    }
    if (body.text.length > MAX_SUMMARY_CHARS) {
      sendJson(res, 400, { error: `summary text exceeds ${MAX_SUMMARY_CHARS} characters` })
      return
    }
    const summary = await serialize(() => saveSummaryText(key, body.text))
    sendJson(res, 200, { ok: true, key, summary })
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
  }
}

/** Prompt input for the summarizer: metadata plus the (capped) raw SKILL.md text. */
function buildSummaryInput(skill, sourceText) {
  const truncated = sourceText.length > GENERATION_SOURCE_LIMIT
  const source = truncated ? sourceText.slice(0, GENERATION_SOURCE_LIMIT) : sourceText
  const parts = [`技能名称：${skill.name || skill.displayName || '(unnamed)'}`]
  if (skill.description) parts.push(`frontmatter description：${skill.description}`)
  if (skill.whenToUse) parts.push(`frontmatter whenToUse：${skill.whenToUse}`)
  parts.push('', 'SKILL.md 原文：', '"""', source, '"""')
  if (truncated) parts.push('', `注意：原文过长，这里只包含前 ${GENERATION_SOURCE_LIMIT} 个字符。`)
  return parts.join('\n')
}

/**
 * POST /skill-map/summary/generate — { key }.
 * Streams NDJSON lines: start → delta* → done | error. Nothing is saved here:
 * the UI shows the draft and the user decides whether to save it.
 */
async function serveGenerate(req, res, ctx) {
  const blocked = writeGuard(req)
  if (blocked) {
    sendJson(res, blocked.status, { error: blocked.error }, blocked.headers ?? {})
    return
  }
  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
    return
  }
  const key = typeof body.key === 'string' ? body.key : ''
  if (!key) {
    sendJson(res, 400, { error: 'key is required' })
    return
  }

  const llm = typeof ctx?.get === 'function' ? ctx.get('llm') : undefined
  const defaults = typeof ctx?.get === 'function' ? ctx.get('agentDefaultModel') : undefined
  if (
    !llm ||
    typeof llm.prepareCall !== 'function' ||
    !defaults ||
    typeof defaults.currentSelection !== 'function'
  ) {
    sendJson(res, 503, { error: 'LLM 服务不可用：缺少 llm 或 agentDefaultModel 服务' })
    return
  }

  let found
  let raw
  try {
    const { report } = await inventory()
    const all = [...report.active, ...report.shadowed, ...report.invalid, ...report.disabled]
    found = all.find((skill) => skillKey(skill) === key)
    if (!found) {
      sendJson(res, 404, { error: 'skill not found in the current inventory' })
      return
    }
    raw = await readFile(found.path)
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
    return
  }

  const sourceHash = sha256Hex(raw)
  const input = buildSummaryInput(found, raw.toString('utf8'))

  const controller = new AbortController()
  let clientGone = false
  const onClose = () => {
    if (!res.writableEnded) {
      clientGone = true
      controller.abort()
    }
  }
  if (typeof res.on === 'function') res.on('close', onClose)
  const timer = setTimeout(() => controller.abort(), GENERATION_TIMEOUT_MS)

  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  })
  const send = (event) => {
    if (!clientGone && !res.writableEnded) res.write(`${JSON.stringify(event)}\n`)
  }
  try {
    const selection = defaults.currentSelection()
    if (!selection || !selection.provider || !selection.model) throw new Error('没有可用的默认模型')
    const proposal = { provider: selection.provider, model: selection.model, maxTokens: GENERATION_MAX_TOKENS }
    if (selection.reasoningEffort) proposal.reasoningEffort = selection.reasoningEffort
    const prepared = await llm.prepareCall(proposal, controller.signal)
    send({ type: 'start', provider: selection.provider, model: selection.model })
    let text = ''
    let kind = null
    let failure = null
    const options = {
      ...prepared.config,
      messages: [{ role: 'user', content: [{ type: 'text', text: input }] }],
      system: SUMMARY_SYSTEM_PROMPT,
      signal: controller.signal,
    }
    for await (const chunk of prepared.stream(options)) {
      if (chunk.type === 'text-delta') {
        text += chunk.text
        send({ type: 'delta', text: chunk.text })
      } else if (chunk.type === 'finish') {
        kind = chunk.reason?.kind ?? null
        failure = chunk.reason?.failure ?? null
      }
    }
    if (kind === 'error' || kind === 'aborted') {
      throw new Error((failure && (failure.message || failure.code)) || `模型调用中断（${kind}）`)
    }
    if (!text.trim()) throw new Error('模型没有返回文本')
    send({ type: 'done', text, sourceHash, provider: selection.provider, model: selection.model })
  } catch (error) {
    if (!clientGone) send({ type: 'error', error: errorMessage(error) })
  } finally {
    clearTimeout(timer)
    if (typeof res.off === 'function') res.off('close', onClose)
    if (!res.writableEnded) res.end()
  }
}

/** Every skill object across the four status buckets of one report. */
function allSkills(report) {
  return [...report.active, ...report.shadowed, ...report.invalid, ...report.disabled]
}

function findSkillByKey(report, key) {
  return allSkills(report).find((skill) => skillKey(skill) === key)
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

/**
 * Decide whether the file behind `found` may be modified through the API.
 * Returns an Error carrying `status` (404/403) or null when the edit is allowed.
 *
 * The client only ever sends a cache key, never a path, so traversal is already
 * impossible; these checks additionally make sure the resolved file really is
 * a plain file inside one of the discovery roots (no symlink escape) and lies
 * in a root this plugin is allowed to write: bundled/runtime skills (rank >= 600)
 * are read-only, as are invalid and disabled entries (enable them first via the
 * rename the scanner expects: SKILL.md.disabled -> SKILL.md).
 */
async function editableError(found, report) {
  if (!found) return httpError(404, 'skill not found in the current inventory')
  if (found.status !== 'active' && found.status !== 'shadowed') {
    return httpError(403, `技能状态为「${found.status}」，只有生效或被遮蔽的技能可以编辑`)
  }
  if (typeof found.rank === 'number' && found.rank >= 600) {
    return httpError(403, '内置或运行时技能（rank 600）只读，不能编辑磁盘文件')
  }
  const root = report.roots.find(
    (item) => item.exists && item.skills.some((skill) => skill.path === found.path),
  )
  if (!root) return httpError(403, '技能不在已知的发现目录中')
  try {
    const stats = await lstat(found.path)
    if (stats.isSymbolicLink()) return httpError(403, '技能文件是符号链接，出于安全考虑不能编辑')
    const [rootReal, targetReal] = await Promise.all([realpath(root.path), realpath(found.path)])
    const rel = relative(rootReal, targetReal)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      return httpError(403, '技能文件不在其发现目录内（符号链接逃逸），不能编辑')
    }
    await access(found.path, constants.W_OK)
  } catch (error) {
    return httpError(403, `技能文件不可写或无法访问：${errorMessage(error)}`)
  }
  return null
}

/**
 * POST /skill-map/skill/save — { key, sha256, edit }.
 * sha256 must equal the file's current hash (the UI sends the hash the detail
 * view was built from); a mismatch means someone edited the file in between
 * and the save is refused with 409 instead of overwriting their change.
 * The current content is snapshotted into the backup store *before* the atomic
 * write; if the snapshot fails nothing is written.
 */
async function serveSave(req, res) {
  const blocked = writeGuard(req)
  if (blocked) {
    sendJson(res, blocked.status, { error: blocked.error }, blocked.headers ?? {})
    return
  }
  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
    return
  }
  const key = typeof body.key === 'string' ? body.key : ''
  if (!key) {
    sendJson(res, 400, { error: 'key is required' })
    return
  }
  if (typeof body.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(body.sha256)) {
    sendJson(res, 400, { error: 'sha256 of the current file is required' })
    return
  }
  let edit
  try {
    edit = normalizeEdit(body.edit)
  } catch (error) {
    sendJson(res, 400, { error: errorMessage(error) })
    return
  }
  try {
    const { report } = await inventory()
    const found = findSkillByKey(report, key)
    const denied = await editableError(found, report)
    if (denied) {
      sendJson(res, denied.status, { error: denied.message })
      return
    }
    const outcome = await serialize(async () => {
      const current = await readFile(found.path)
      const currentHash = sha256Hex(current)
      if (currentHash !== body.sha256) {
        throw httpError(409, '技能文件已被外部修改，请刷新后重试')
      }
      const currentText = current.toString('utf8')
      const nextText = buildEditedSkill(currentText, edit, found.name ?? null)
      if (nextText === currentText) return { unchanged: true, sha256: currentHash, backup: null }
      const backup = await createBackup({ key, content: currentText, op: 'edit', name: found.name ?? null })
      await writeSkillFileAtomic(found.path, nextText)
      return { unchanged: false, sha256: sha256Hex(Buffer.from(nextText, 'utf8')), backup }
    })
    if (!outcome.unchanged) await inventory()
    sendJson(res, 200, { ok: true, key, ...outcome })
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
  }
}

/**
 * GET|HEAD /skill-map/skill/history?key=<skill key>[&file=<backup file>].
 * Without `file`: the snapshot list newest first, each flagged `current` when
 * its hash equals the file on disk right now.
 * With `file`: the text of that one snapshot (for the diff view).
 */
async function serveHistory(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: `method ${req.method} not allowed` }, { allow: 'GET, HEAD' })
    return
  }
  let query
  try {
    query = new URL(req.url ?? '/', 'http://localhost').searchParams
  } catch {
    sendJson(res, 400, { error: 'bad request url' })
    return
  }
  const key = query.get('key') ?? ''
  if (!key) {
    sendJson(res, 400, { error: 'missing key query parameter' })
    return
  }
  try {
    const { report } = await inventory()
    const found = findSkillByKey(report, key)
    if (!found) {
      sendJson(res, 404, { error: 'skill not found in the current inventory' })
      return
    }
    const file = query.get('file')
    if (file) {
      if (!/^[A-Za-z0-9._-]+\.md$/.test(file)) {
        sendJson(res, 400, { error: 'invalid backup file name' })
        return
      }
      let text
      try {
        text = await readBackup({ key, file })
      } catch (error) {
        sendJson(res, 404, { error: errorMessage(error) })
        return
      }
      const items = await listBackups({ key })
      const item = items.find((entry) => entry.file === file) ?? null
      sendJson(res, 200, { ok: true, file, text, item })
      return
    }
    const items = await listBackups({ key })
    let currentSha = null
    try {
      currentSha = sha256Hex(await readFile(found.path))
    } catch {
      currentSha = null
    }
    const value = {
      ok: true,
      key,
      currentSha,
      items: items.map((item) => ({ ...item, current: currentSha !== null && item.sha256 === currentSha })),
    }
    const text = JSON.stringify(value)
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text),
    })
    res.end(req.method === 'HEAD' ? undefined : text)
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
  }
}

/**
 * POST /skill-map/skill/restore — { key, file }.
 * Restores the backup `file`. The content being replaced is itself snapshotted
 * first (op "restore"), so a restore can be undone from the same history list.
 */
async function serveRestore(req, res) {
  const blocked = writeGuard(req)
  if (blocked) {
    sendJson(res, blocked.status, { error: blocked.error }, blocked.headers ?? {})
    return
  }
  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
    return
  }
  const key = typeof body.key === 'string' ? body.key : ''
  if (!key) {
    sendJson(res, 400, { error: 'key is required' })
    return
  }
  const file = typeof body.file === 'string' ? body.file : ''
  if (!/^[A-Za-z0-9._-]+\.md$/.test(file)) {
    sendJson(res, 400, { error: 'invalid backup file name' })
    return
  }
  try {
    const { report } = await inventory()
    const found = findSkillByKey(report, key)
    const denied = await editableError(found, report)
    if (denied) {
      sendJson(res, denied.status, { error: denied.message })
      return
    }
    let snapshot
    try {
      snapshot = await readBackup({ key, file })
    } catch (error) {
      sendJson(res, 404, { error: errorMessage(error) })
      return
    }
    const outcome = await serialize(async () => {
      const current = await readFile(found.path)
      const currentText = current.toString('utf8')
      if (currentText === snapshot) {
        return { unchanged: true, sha256: sha256Hex(current), backup: null }
      }
      const backup = await createBackup({ key, content: currentText, op: 'restore', name: found.name ?? null })
      await writeSkillFileAtomic(found.path, snapshot)
      return { unchanged: false, sha256: sha256Hex(Buffer.from(snapshot, 'utf8')), backup }
    })
    if (!outcome.unchanged) await inventory()
    sendJson(res, 200, { ok: true, key, file, ...outcome })
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
  }
}

// ---------------------------------------------------------------------------
// Phase 4 — installing skills from a GitHub repository or a ZIP upload
// ---------------------------------------------------------------------------

const pathExistsDir = (target) => access(target).then(() => true, () => false)

function installLimits() {
  return {
    maxArchiveBytes: MAX_ARCHIVE_BYTES,
    maxUploadZipBytes: MAX_UPLOAD_ZIP_BYTES,
    maxExtractBytes: MAX_EXTRACT_BYTES,
    maxEntries: MAX_ENTRIES,
  }
}

/** Normalize `{ spec | owner+repo, branch?, directory? }` into GitHub coordinates. */
function resolveGithubRequest(body) {
  const rawSpec =
    typeof body.spec === 'string' && body.spec.trim()
      ? body.spec.trim()
      : typeof body.owner === 'string' && typeof body.repo === 'string' && body.owner.trim() && body.repo.trim()
        ? `${body.owner.trim()}/${body.repo.trim()}`
        : ''
  if (!rawSpec) throw httpError(400, '请填写仓库地址，例如 owner/repo 或 GitHub 链接')
  let parsed
  try {
    parsed = parseRepoSpec(rawSpec)
  } catch (error) {
    throw httpError(400, errorMessage(error))
  }
  const branch = typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : parsed.branch
  if (!isValidGitBranch(branch)) throw httpError(400, `分支名无效：${branch}`)
  let directory =
    typeof body.directory === 'string' && body.directory.trim() ? body.directory.trim().replace(/^\/+|\/+$/g, '') : parsed.directory
  if (directory && (directory.includes('..') || directory.includes('\\'))) throw httpError(400, '目录参数无效')
  return { owner: parsed.owner, repo: parsed.repo, branch, directory: directory ?? '' }
}

function decodeZipUpload(body) {
  const data = typeof body.zipBase64 === 'string' ? body.zipBase64 : ''
  if (!data) throw httpError(400, '请先选择一个 ZIP 文件')
  let buffer
  try {
    buffer = Buffer.from(data, 'base64')
  } catch {
    throw httpError(400, 'ZIP 数据格式不正确')
  }
  if (buffer.length === 0) throw httpError(400, 'ZIP 文件是空的')
  if (buffer.length > MAX_UPLOAD_ZIP_BYTES) {
    throw httpError(413, `ZIP 文件过大（上限 ${Math.round(MAX_UPLOAD_ZIP_BYTES / 1024 / 1024)} MiB）`)
  }
  const zipFileName =
    typeof body.zipFileName === 'string' && body.zipFileName.trim() ? body.zipFileName.trim().slice(0, 200) : 'upload.zip'
  return { buffer, zipFileName }
}

/**
 * GET /skill-map/install/options — install destinations with their absolute
 * paths, the rememberd default target and the size limits the UI should show.
 */
async function serveInstallOptions(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: `method ${req.method} not allowed` }, { allow: 'GET, HEAD' })
    return
  }
  try {
    const report = await collect({ cwd: process.cwd() })
    let settings = null
    try {
      settings = await loadSettings()
    } catch {
      settings = null
    }
    const destinations = [
      { target: 'user-dsh', label: '全局 · ~/.dsh/skills', path: join(report.dshHome, 'skills') },
      { target: 'project', label: '当前工作区 · .dsh/skills', path: join(report.projectRoot, '.dsh', 'skills') },
      { target: 'custom', label: '自定义目录', path: '' },
    ]
    for (const item of destinations) item.exists = item.path ? await pathExistsDir(item.path) : false
    const value = {
      ok: true,
      defaultTarget: typeof settings?.defaultTarget === 'string' ? settings.defaultTarget : 'user-dsh',
      defaultCustomDir: typeof settings?.defaultCustomDir === 'string' ? settings.defaultCustomDir : '',
      destinations,
      projectRoot: report.projectRoot,
      dshHome: report.dshHome,
      limits: installLimits(),
    }
    const text = JSON.stringify(value)
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text),
    })
    res.end(req.method === 'HEAD' ? undefined : text)
  } catch (error) {
    sendJson(res, 500, { error: errorMessage(error) })
  }
}

/**
 * POST /skill-map/install/preview — { source: 'github', spec, branch?, directory? }
 * or { source: 'zip', zipBase64, zipFileName? }. Downloads / decodes the archive
 * into a temp dir of its own and lists every bundle with a SKILL.md inside.
 * Nothing is written into any skill root here.
 */
async function serveInstallPreview(req, res) {
  const blocked = writeGuard(req)
  if (blocked) {
    sendJson(res, blocked.status, { error: blocked.error }, blocked.headers ?? {})
    return
  }
  let body
  try {
    body = await readJsonBody(req, MAX_INSTALL_BODY_BYTES)
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
    return
  }
  try {
    if (body.source === 'zip') {
      const { buffer, zipFileName } = decodeZipUpload(body)
      const discovery = await discoverArchive(buffer, { owner: '', repo: zipFileName })
      sendJson(res, 200, {
        ok: true,
        source: 'zip',
        zipFileName,
        skills: discovery.skills,
        skippedEntries: discovery.skippedEntries,
      })
      return
    }
    const ref = resolveGithubRequest(body)
    const archive = await fetchRepoArchive(ref)
    const discovery = await discoverArchive(archive.buffer, { owner: ref.owner, repo: ref.repo })
    sendJson(res, 200, {
      ok: true,
      source: 'github',
      owner: ref.owner,
      repo: ref.repo,
      branch: archive.branch,
      directory: ref.directory,
      skills: discovery.skills,
      skippedEntries: discovery.skippedEntries,
    })
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
  }
}

/**
 * POST /skill-map/install — installs one skill (GitHub with `directory`) or
 * every valid bundle (ZIP / single-skill GitHub repo) into a skill root.
 * Body: { source: 'github', spec, branch?, directory?, target, destDir? }
 *    or { source: 'zip', zipBase64, zipFileName?, target, destDir? }.
 * `target` is 'user-dsh' (<dshHome>/skills, rank 400), 'project'
 * (<projectRoot>/.dsh/skills, rank 100) or 'custom' (absolute `destDir`).
 * Existing names are never overwritten — they are reported as conflicts.
 * After the copy, installed entries get an `origin` record in cache.json and
 * the chosen target is saved as the default for the next install.
 */
async function serveInstall(req, res) {
  const blocked = writeGuard(req)
  if (blocked) {
    sendJson(res, blocked.status, { error: blocked.error }, blocked.headers ?? {})
    return
  }
  let body
  try {
    body = await readJsonBody(req, MAX_INSTALL_BODY_BYTES)
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
    return
  }
  try {
    const zipMode = body.source === 'zip'
    const target = body.target === 'project' || body.target === 'custom' ? body.target : 'user-dsh'
    let ref = null
    let buffer
    let zipFileName = ''
    if (zipMode) {
      const upload = decodeZipUpload(body)
      buffer = upload.buffer
      zipFileName = upload.zipFileName
    } else {
      ref = resolveGithubRequest(body)
      const archive = await fetchRepoArchive(ref)
      buffer = archive.buffer
      ref.branch = archive.branch
    }
    const { report } = await inventory()
    let destRoot
    if (target === 'project') {
      destRoot = join(report.projectRoot, '.dsh', 'skills')
    } else if (target === 'custom') {
      const custom = typeof body.destDir === 'string' ? body.destDir.trim() : ''
      if (!custom) throw httpError(400, '请填写自定义安装目录（绝对路径）')
      if (!isAbsolute(custom)) throw httpError(400, '自定义安装目录必须是绝对路径')
      destRoot = resolve(custom)
    } else {
      destRoot = join(report.dshHome, 'skills')
    }
    const scopeDirectory = zipMode
      ? typeof body.directory === 'string'
        ? body.directory.trim()
        : ''
      : ref.directory
    const result = await installArchive(buffer, {
      kind: zipMode ? 'zip' : 'github',
      owner: ref?.owner ?? '',
      repo: ref?.repo ?? '',
      branch: ref?.branch ?? '',
      directory: scopeDirectory,
      zipFileName,
      destRoot,
    })
    const { report: after } = await inventory()
    const installed = result.installed.map((item) => {
      const found = allSkills(after).find((skill) => skill.path === item.skillPath) ?? null
      return { ...item, key: found ? skillKey(found) : null, status: found?.status ?? null, rank: found?.rank ?? null }
    })
    const withKey = installed.filter((item) => item.key)
    if (withKey.length > 0) {
      try {
        await serialize(async () => {
          const cache = await loadCache()
          const installedAt = new Date().toISOString()
          for (const item of withKey) {
            const entry = cache.entries[item.key]
            if (!entry) continue
            entry.origin = {
              kind: zipMode ? 'zip' : 'github',
              ...(zipMode
                ? { zipFileName }
                : { owner: ref.owner, repo: ref.repo, branch: ref.branch, url: `https://github.com/${ref.owner}/${ref.repo}` }),
              directory: item.directory,
              installedAt,
            }
          }
          await saveCache(cache)
        })
      } catch {
        // provenance is best-effort: the skill files are installed either way
      }
    }
    try {
      const settings = await loadSettings()
      await saveSettings({
        ...settings,
        defaultTarget: target,
        ...(target === 'custom' ? { defaultCustomDir: destRoot } : {}),
      })
    } catch {
      // remembering the default is best-effort too
    }
    sendJson(res, 200, {
      ok: true,
      source: zipMode ? 'zip' : 'github',
      ...(zipMode ? { zipFileName } : { owner: ref.owner, repo: ref.repo, branch: ref.branch }),
      target,
      destRoot,
      installed,
      conflicts: result.conflicts,
      skipped: result.skipped,
      skippedEntries: result.skippedEntries,
    })
  } catch (error) {
    sendJson(res, errorStatus(error), { error: errorMessage(error) })
  }
}

/**
 * Register `skill_map` on the calling context's tool registry, and — wherever a
 * Web server exists (it does not in the Electron client) — the JSON routes the
 * browser panel reads. `auth: 'required'` is explicit: DSH >= 0.2.2-rc.2 defaults
 * to it, and these routes expose local paths so anonymous access is never wanted.
 * @param ctx - registrant context carrying `ctx.tools`.
 */
export function apply(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () => {
        const disposeCatalog = webCtx.webServer.register({
          kind: 'exact',
          path: CATALOG_ROUTE,
          handler: serveCatalog,
          auth: 'required',
        })
        const disposeDetail = webCtx.webServer.register({
          kind: 'exact',
          path: DETAIL_ROUTE,
          handler: serveDetail,
          auth: 'required',
        })
        const disposeTags = webCtx.webServer.register({
          kind: 'exact',
          path: TAGS_ROUTE,
          handler: serveTags,
          auth: 'required',
        })
        const disposeSummary = webCtx.webServer.register({
          kind: 'exact',
          path: SUMMARY_ROUTE,
          handler: serveSummary,
          auth: 'required',
        })
        const disposeGenerate = webCtx.webServer.register({
          kind: 'exact',
          path: GENERATE_ROUTE,
          handler: (req, res) => serveGenerate(req, res, webCtx),
          auth: 'required',
        })
        const disposeSave = webCtx.webServer.register({
          kind: 'exact',
          path: SAVE_ROUTE,
          handler: serveSave,
          auth: 'required',
        })
        const disposeHistory = webCtx.webServer.register({
          kind: 'exact',
          path: HISTORY_ROUTE,
          handler: serveHistory,
          auth: 'required',
        })
        const disposeRestore = webCtx.webServer.register({
          kind: 'exact',
          path: RESTORE_ROUTE,
          handler: serveRestore,
          auth: 'required',
        })
        const disposeInstallOptions = webCtx.webServer.register({
          kind: 'exact',
          path: INSTALL_OPTIONS_ROUTE,
          handler: serveInstallOptions,
          auth: 'required',
        })
        const disposeInstallPreview = webCtx.webServer.register({
          kind: 'exact',
          path: INSTALL_PREVIEW_ROUTE,
          handler: serveInstallPreview,
          auth: 'required',
        })
        const disposeInstall = webCtx.webServer.register({
          kind: 'exact',
          path: INSTALL_ROUTE,
          handler: serveInstall,
          auth: 'required',
        })
        const disposers = [
          disposeCatalog,
          disposeDetail,
          disposeTags,
          disposeSummary,
          disposeGenerate,
          disposeSave,
          disposeHistory,
          disposeRestore,
          disposeInstallOptions,
          disposeInstallPreview,
          disposeInstall,
        ]
        return () => {
          for (const dispose of disposers) if (typeof dispose === 'function') dispose()
        }
      },
      'skill-map: catalog, detail, tags, summary, edit, install routes',
    )
  })

  ctx.tools.register({
    name: 'skill_map',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: OUTPUT_SCHEMA,
      render(_args, value) {
        return [{ type: 'text', text: value.text }]
      },
    },
    async execute(args) {
      const { report, cache, cacheError } = await inventory({
        cwd: args.cwd ?? process.cwd(),
        customDirs: args.customDirs ?? [],
      })
      if (args.format === 'json') {
        return { text: JSON.stringify(payload(report, cache, cacheError), null, 2) }
      }
      return { text: renderMarkdown(report) }
    },
  })
}
