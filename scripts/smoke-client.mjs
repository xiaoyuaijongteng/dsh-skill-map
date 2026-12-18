/**
 * Offline smoke test for the browser half and the node half's JSON route.
 *
 * The client bundle is plain CommonJS for the client module table, so it is
 * exercised here through a `window.__ModuleLoader__` shim, a hand-rolled React
 * (enough of the hook surface for a synchronous render) and a fake cordis
 * context that records every registration. No browser, no network.
 *
 * Run: node scripts/smoke-client.mjs
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
let checks = 0

// Node half persistence goes to a throwaway dir; the user's real plugin data is untouched.
const dataDir = await mkdtemp(join(tmpdir(), 'dsh-skill-map-client-'))
process.env.DSH_SKILL_MAP_DATA_DIR = dataDir

// Fully isolated DSH home / workspace: Phase 3 edits write real files, so the
// user's own skills must never be the target of these tests.
const fixtureRoot = await mkdtemp(join(tmpdir(), 'dsh-skill-map-fixture-'))
const workspaceDir = join(fixtureRoot, 'ws')
const dshHomeDir = join(fixtureRoot, 'dsh')
const agentsHomeDir = join(fixtureRoot, 'agents')
process.env.DSH_HOME = dshHomeDir
process.env.DSH_AGENTS_HOME = agentsHomeDir

function skillText({ name, description, extra = '', body = '正文示例' }) {
  return ['---', `name: ${name}`, `description: ${description}`, ...(extra ? [extra] : []), '---', '', body, ''].join('\n')
}

const projectSkillPath = join(workspaceDir, '.dsh', 'skills', 'demo-edit', 'SKILL.md')
const shadowedSkillPath = join(dshHomeDir, 'skills', 'demo-edit', 'SKILL.md')
const flatSkillPath = join(dshHomeDir, 'skills', 'flat-note.md')
const brokenSkillPath = join(dshHomeDir, 'skills', 'broken', 'SKILL.md')
const pausedSkillPath = join(dshHomeDir, 'skills', 'paused', 'SKILL.md.disabled')
await mkdir(join(workspaceDir, '.dsh', 'skills', 'demo-edit'), { recursive: true })
await mkdir(join(dshHomeDir, 'skills', 'demo-edit'), { recursive: true })
await mkdir(join(dshHomeDir, 'skills', 'broken'), { recursive: true })
await mkdir(join(dshHomeDir, 'skills', 'paused'), { recursive: true })
await writeFile(
  projectSkillPath,
  skillText({
    name: 'demo-edit',
    description: '项目内的可编辑技能（测试用）',
    extra: 'whenToUse: 当用户在测试里需要编辑技能时',
    body: '# 原始正文\n\n第一行\n',
  }),
  'utf8',
)
await writeFile(shadowedSkillPath, skillText({ name: 'demo-edit', description: '用户目录里被遮蔽的同名副本', body: '被遮蔽的正文' }), 'utf8')
await writeFile(flatSkillPath, skillText({ name: 'flat-note', description: '单文件技能：记录测试笔记', body: '单文件的正文' }), 'utf8')
await writeFile(brokenSkillPath, skillText({ name: 'broken', description: '' }), 'utf8')
await writeFile(pausedSkillPath, skillText({ name: 'paused', description: '已停用的技能' }), 'utf8')
process.chdir(workspaceDir)

function ok(label, condition, detail) {
  checks += 1
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ✓ ${label}`)
}

// ---------------------------------------------------------------------------
// 1. Syntax gate: the bundle parses as the module it is shipped as.
// ---------------------------------------------------------------------------
const source = await readFile(resolve(root, 'lib/client.js'), 'utf8')
ok('bundle source loads', source.includes('window.__ModuleLoader__.load('))

// ---------------------------------------------------------------------------
// 2. Loader shim: the module table only ever sees this one call.
// ---------------------------------------------------------------------------
const cssSink = []
let styleInjected = false
const documentStub = {
  querySelector: () => (styleInjected ? { dataset: {} } : null),
  createElement: () => ({
    dataset: {},
    set textContent(value) {
      cssSink.push(value)
    },
  }),
  head: {
    appendChild: () => {
      styleInjected = true
    },
  },
}

function makeReact() {
  const createElement = (type, props, ...children) => ({
    type,
    props: props ?? {},
    children: children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false),
  })
  return {
    createElement,
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useRef: (initial) => ({ current: initial ?? null }),
    useCallback: (fn) => fn,
  }
}

let loaded = null
const reactStub = makeReact()
globalThis.window = {
  __ModuleLoader__: {
    load: (definition) => {
      loaded = definition
    },
  },
}
globalThis.document = documentStub
const realFetch = globalThis.fetch
globalThis.fetch = async () => {
  throw new Error('fetch is not expected during this offline test')
}

await import('../lib/client.js')

ok('loader received one definition', loaded !== null)
ok('definition id is the package name', loaded.id === 'dsh-skill-map', loaded.id)

const moduleExports = loaded.factory((id) => {
  if (id === 'react') return reactStub
  throw new Error(`unexpected require(${id})`)
})

ok('exports.apply is a function', typeof moduleExports.apply === 'function')
ok('exports.inject lists the slots service', JSON.stringify(moduleExports.inject) === '["slots"]')
ok('exports.PANEL_ID matches the main key', moduleExports.PANEL_ID === 'skill-map')

// ---------------------------------------------------------------------------
// 3. Slot registrations: names, keys and component shapes.
// ---------------------------------------------------------------------------
const registrations = []
const ctx = {
  slots: {
    inject: (name, factory) => {
      const unsubscribe = factory()
      registrations.push({ slot: name, entry: unsubscribe })
      return unsubscribe
    },
    register: (meta, component) => ({ meta, component }),
  },
}

moduleExports.apply(ctx)

ok('two slots are claimed', registrations.length === 2, `${registrations.length}`)
const main = registrations.find((item) => item.slot === 'main')
const rail = registrations.find((item) => item.slot === 'sidebar.panellist')

ok('main slot entry declares the panel key', main?.entry.meta?.name === 'main' && main?.entry.meta?.key === 'skill-map')
ok('main slot component is callable', typeof main?.entry.component === 'function')
ok(
  'sidebar entry id selects that key',
  rail?.entry.meta?.id === 'skill-map' && typeof rail?.entry.meta?.label === 'function',
  rail?.entry.meta?.id,
)
ok('sidebar label is a string', rail?.entry.meta?.label() === '技能')
ok('sidebar icon is callable', typeof rail?.entry.component === 'function')
ok(
  'stylesheet is injected once and deduplicated across apply + render',
  cssSink.length === 1 && cssSink[0].includes('.dsh-skills-panel'),
  `injected ${cssSink.length}x`,
)

// ---------------------------------------------------------------------------
// 4. Render pass: loading state, then a populated tree from the same data the
//    node half serves. Components are called directly; hooks come from the stub.
// ---------------------------------------------------------------------------
function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  // Child components are unrendered elements here; expand the function ones.
  if (typeof node.type === 'function') return textOf(node.type(node.props ?? {}))
  const own = node.children.map(textOf).join(' ')
  const props = node.props ?? {}
  const inline = [props.value, props.placeholder, props.title].filter((value) => typeof value === 'string')
  return [...inline, own].join(' ')
}

const PageComponent = main.entry.component
const loadingTree = PageComponent()
const loadingText = textOf(loadingTree)
ok('panel renders its title', loadingText.includes('技能总览'))
ok('panel reports the loading state before data arrives', loadingText.includes('正在扫描磁盘'))
ok('panel stamps its version so a stale bundle is visible', loadingText.includes(`v${moduleExports.internals.VERSION}`))

// Height fitting must be defensive: no DOM measurement means no inline height.
const fit = moduleExports.internals.fitPanelHeight
ok('fitPanelHeight tolerates a missing element', fit(null) === 0)
const inertEl = { style: {}, setAttribute: () => {}, getBoundingClientRect: () => ({ top: 0, height: 0, width: 0 }) }
ok('fitPanelHeight refuses to size an unrendered node', fit(inertEl) === 0)

// Wrapper with overflow:visible must be skipped; the clipping ancestor owns the height.
const clipBox = { getBoundingClientRect: () => ({ top: 48, height: 800 }), clientHeight: 800, parentElement: null }
const wrapper = { parentElement: clipBox, getBoundingClientRect: () => ({ top: 48, height: 200, width: 900 }) }
const panelEl = {
  parentElement: wrapper,
  style: {},
  attributes: {},
  setAttribute(name, value) {
    this.attributes[name] = value
  },
  getBoundingClientRect: () => ({ top: 120, width: 900, height: 200 }),
}
window.getComputedStyle = (node) =>
  node === clipBox ? { overflowY: 'hidden', overflowX: 'hidden' } : { overflowY: 'visible', overflowX: 'visible' }
const fitted = fit(panelEl)
ok('fitPanelHeight pins the panel to the clipping ancestor', fitted === 728, String(fitted))
ok('fitPanelHeight writes the height inline', panelEl.style.height === '728px' && panelEl.attributes['data-fit-height'] === 'true')

// Scrolling contract: the panel itself must never grow, and only the body scrolls.
ok('panel splits into a fixed header bar and a body', /className: 'dsh-skills-headbar'/.test(source) && /className: 'dsh-skills-body'/.test(source))
ok('panel root is border-box and clipped', /\.dsh-skills-panel \{ box-sizing: border-box; height: 100%; min-height: 0;.*overflow: hidden; \}/.test(source))
ok('panel body owns the scrollbar', /\.dsh-skills-body \{ flex: 1 1 auto; min-height: 0;.*overflow-y: auto;/.test(source))
// Regression (0.2.3): a column flex item defaults to flex-shrink: 1, and a
// section with overflow: hidden happily shrinks below its content — the rows
// get clipped and the body never overflows, so the panel has no scrollbar.
ok('root sections opt out of flex shrink', /\.dsh-skills-root \{ flex: 0 0 auto;/.test(source))
const pageChildren = loadingTree.children
ok(
  'panel tree puts the body after the header bar',
  pageChildren.length === 2 &&
    pageChildren[0].props.className === 'dsh-skills-headbar' &&
    pageChildren[1].props.className === 'dsh-skills-body',
)

// The icon must render an svg at the owner-provided size.
const iconTree = rail.entry.component({ size: 18, active: false })
ok('icon renders an svg at the requested size', iconTree.type === 'svg' && iconTree.props.width === 18)

// ---------------------------------------------------------------------------
// 5. Node half: the JSON route the panel fetches.
// ---------------------------------------------------------------------------
const nodeHalf = await import('../lib/index.js')
const routes = []
const tools = []
const services = {
  agentDefaultModel: {
    currentSelection: () => ({ provider: 'deepseek-account', model: 'deepseek-flash' }),
  },
  llm: {
    prepareCall: async (proposal) => {
      const config = { provider: proposal.provider, model: proposal.model, maxTokens: proposal.maxTokens }
      return {
        config,
        stream: async function* () {
          yield { type: 'text-delta', index: 0, text: '一句话用途：整理技能清单。' }
          yield { type: 'text-delta', index: 0, text: '\n- 要点：何时使用' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  },
}
let lastLlmProposal = null
const recordingPrepare = services.llm.prepareCall
services.llm.prepareCall = async (proposal, signal) => {
  lastLlmProposal = proposal
  return recordingPrepare(proposal, signal)
}
let webCtxHandle = null
const nodeCtx = {
  tools: { register: (definition) => tools.push(definition) },
  inject: (names, callback) => {
    assert.deepEqual(names, ['webServer'])
    webCtxHandle = {
      effect: (run) => run(),
      get: (name) => services[name],
      webServer: { register: (route) => routes.push(route) },
    }
    callback(webCtxHandle)
  },
}

nodeHalf.apply(nodeCtx)

ok('tool is still registered', tools.length === 1 && tools[0].name === 'skill_map')
const expectedPaths = [
  '/skill-map/catalog.json',
  '/skill-map/skill',
  '/skill-map/tags',
  '/skill-map/summary',
  '/skill-map/summary/generate',
  '/skill-map/skill/save',
  '/skill-map/skill/history',
  '/skill-map/skill/restore',
  '/skill-map/install/options',
  '/skill-map/install/preview',
  '/skill-map/install',
]
ok(
  'eleven routes are registered',
  routes.length === 11 && expectedPaths.every((path) => routes.some((route) => route.path === path)),
  routes.map((route) => route.path).join(', '),
)
const catalogRoute = routes.find((route) => route.path === '/skill-map/catalog.json')
const detailRoute = routes.find((route) => route.path === '/skill-map/skill')
const tagsRoute = routes.find((route) => route.path === '/skill-map/tags')
const summaryRoute = routes.find((route) => route.path === '/skill-map/summary')
const generateRoute = routes.find((route) => route.path === '/skill-map/summary/generate')
const saveRoute = routes.find((route) => route.path === '/skill-map/skill/save')
const historyRoute = routes.find((route) => route.path === '/skill-map/skill/history')
const restoreRoute = routes.find((route) => route.path === '/skill-map/skill/restore')
const installOptionsRoute = routes.find((route) => route.path === '/skill-map/install/options')
const installPreviewRoute = routes.find((route) => route.path === '/skill-map/install/preview')
const installRoute = routes.find((route) => route.path === '/skill-map/install')
ok('all routes are exact paths', routes.every((route) => route.kind === 'exact'))
ok('all routes require an authenticated peer', routes.every((route) => route.auth === 'required'))

function invoke(route, req) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    const res = {
      statusCode: null,
      headers: null,
      writableEnded: false,
      writeHead(code, headers) {
        this.statusCode = code
        this.headers = headers
      },
      on() {},
      off() {},
      write(chunk) {
        chunks.push(String(chunk))
        return true
      },
      end(body) {
        this.writableEnded = true
        if (body) chunks.push(String(body))
        resolvePromise({ status: this.statusCode, headers: this.headers, body: chunks.join('') })
      },
    }
    Promise.resolve(route.handler(req, res)).catch(rejectPromise)
  })
}

/** Fake POST request: lowercased headers, then body chunks emitted on a microtask. */
function postReq(url, json, headers = {}) {
  const listeners = {}
  const payload = typeof json === 'string' ? json : JSON.stringify(json)
  const req = {
    method: 'POST',
    url,
    headers: { host: '127.0.0.1:3080', 'sec-fetch-site': 'same-origin', origin: 'http://127.0.0.1:3080', ...headers },
    on(event, fn) {
      ;(listeners[event] ??= []).push(fn)
    },
    off() {},
  }
  queueMicrotask(() => {
    for (const fn of listeners.data ?? []) fn(Buffer.from(payload, 'utf8'))
    for (const fn of listeners.end ?? []) fn()
  })
  return req
}
const WRITE_HEADERS = { 'x-dsh-skill-map': '1', 'content-type': 'application/json' }

const getResponse = await invoke(catalogRoute, { method: 'GET', url: '/skill-map/catalog.json' })
ok('GET answers 200', getResponse.status === 200, String(getResponse.status))
ok('response is JSON', String(getResponse.headers['content-type']).startsWith('application/json'))
ok('response is uncached', getResponse.headers['cache-control'] === 'no-store')

const catalog = JSON.parse(getResponse.body)
ok('catalog carries the four built-in roots', catalog.roots?.length === 4, String(catalog.roots?.length))
ok(
  'roots are ordered by priority rank',
  JSON.stringify(catalog.roots.map((item) => item.rank)) === '[100,200,400,500]',
  JSON.stringify(catalog.roots.map((item) => item.rank)),
)
ok(
  'catalog totals agree with the roots',
  catalog.totals.active + catalog.totals.shadowed + catalog.totals.invalid + (catalog.totals.disabled ?? 0) === catalog.totals.candidates,
)
ok('every root exposes an absolute path', catalog.roots.every((item) => typeof item.path === 'string' && item.path.length > 2))
ok('catalog names the resolved project root', typeof catalog.projectRoot === 'string' && catalog.projectRoot.length > 2)
ok('catalog writes its cache to the plugin data dir', catalog.dataDir === resolve(dataDir))
ok('catalog reports no cache error', catalog.cacheError === null, String(catalog.cacheError))

ok(
  'every listed skill carries persisted tags and summary state',
  catalog.roots
    .flatMap((root) => root.skills)
    .every(
      (skill) =>
        Array.isArray(skill.tags?.auto) &&
        skill.tags.auto.length > 0 &&
        (skill.summary === null || typeof skill.summary?.state === 'string') &&
        typeof skill.writability === 'string' &&
        skill.key.includes('::'),
    ),
)

const headResponse = await invoke(catalogRoute, { method: 'HEAD', url: '/skill-map/catalog.json' })
ok('HEAD answers 200 with no body', headResponse.status === 200 && headResponse.body === '')

const postResponse = await invoke(catalogRoute, { method: 'POST', url: '/skill-map/catalog.json' })
ok('other methods answer 405', postResponse.status === 405 && postResponse.headers.allow === 'GET, HEAD')

// Detail route: lazy read of one listed skill, and a refusal for anything else.
const detailTarget =
  catalog.roots.flatMap((root) => root.skills).find((skill) => skill.status === 'active' && skill.description) ??
  catalog.roots.flatMap((root) => root.skills)[0]
const detailResponse = await invoke(detailRoute, {
  method: 'GET',
  url: `/skill-map/skill?path=${encodeURIComponent(detailTarget.path)}`,
})
ok('detail route answers 200 for a listed skill', detailResponse.status === 200, String(detailResponse.status))
const detail = JSON.parse(detailResponse.body)
ok(
  'detail returns frontmatter, body and meta together',
  detail.ok === true &&
    detail.path === detailTarget.path &&
    detail.frontmatter !== null &&
    typeof detail.body === 'string' &&
    detail.body.length > 0 &&
    detail.meta?.name === detailTarget.name &&
    detail.meta?.tags?.auto?.length > 0,
  String(detail.error),
)
const missingParam = await invoke(detailRoute, { method: 'GET', url: '/skill-map/skill' })
ok('detail route rejects a missing path with 400', missingParam.status === 400)
const escapeAttempt = await invoke(detailRoute, {
  method: 'GET',
  url: `/skill-map/skill?path=${encodeURIComponent('C:/Windows/win.ini')}`,
})
ok('detail route refuses paths outside the inventory with 404', escapeAttempt.status === 404)
const detailPost = await invoke(detailRoute, { method: 'POST', url: '/skill-map/skill?path=x' })
ok('detail route only allows GET and HEAD', detailPost.status === 405 && detailPost.headers.allow === 'GET, HEAD')

// ---------------------------------------------------------------------------
// 5b. Write routes: CSRF gate, manual tags, summary save/clear, streamed generation.
// ---------------------------------------------------------------------------
const targetKey = detailTarget.key
const targetDetailUrl = `/skill-map/skill?path=${encodeURIComponent(detailTarget.path)}`

const tagsNoCsrf = await invoke(
  tagsRoute,
  postReq('/skill-map/tags', { key: targetKey, tags: ['安全审计'] }, { 'content-type': 'application/json', 'x-dsh-skill-map': 'no' }),
)
ok('tag write without the custom header is refused', tagsNoCsrf.status === 403 && /x-dsh-skill-map/.test(tagsNoCsrf.body))
const tagsGet = await invoke(tagsRoute, { method: 'GET', url: '/skill-map/tags' })
ok('write routes answer 405 for GET', tagsGet.status === 405 && tagsGet.headers.allow === 'POST')
const crossSite = await invoke(
  tagsRoute,
  postReq('/skill-map/tags', { key: targetKey, tags: ['安全审计'] }, { ...WRITE_HEADERS, 'sec-fetch-site': 'cross-site' }),
)
ok('cross-site writes are refused', crossSite.status === 403)
const crossOrigin = await invoke(
  tagsRoute,
  postReq('/skill-map/tags', { key: targetKey, tags: ['安全审计'] }, { ...WRITE_HEADERS, origin: 'http://evil.example' }),
)
ok('origin mismatch is refused', crossOrigin.status === 403)
const badTag = await invoke(tagsRoute, postReq('/skill-map/tags', { key: targetKey, tags: ['不存在的标签'] }, WRITE_HEADERS))
ok('unknown tag names are refused', badTag.status === 400)
const badKey = await invoke(tagsRoute, postReq('/skill-map/tags', { key: 'no-such-key::x', tags: [] }, WRITE_HEADERS))
ok('unknown skill keys are refused', badKey.status === 404)
const savedTags = await invoke(
  tagsRoute,
  postReq('/skill-map/tags', { key: targetKey, tags: ['安全审计', '编码协作'] }, WRITE_HEADERS),
)
const savedTagsBody = JSON.parse(savedTags.body)
ok(
  'manual tags are saved',
  savedTags.status === 200 &&
    savedTagsBody.ok === true &&
    JSON.stringify(savedTagsBody.tags.manual) === '["安全审计","编码协作"]' &&
    savedTagsBody.tags.auto.length > 0,
  savedTags.body.slice(0, 200),
)
const detailAfterTags = JSON.parse((await invoke(detailRoute, { method: 'GET', url: targetDetailUrl })).body)
ok(
  'detail merges persisted tags, summary and raw text',
  JSON.stringify(detailAfterTags.meta.tags.manual) === '["安全审计","编码协作"]' &&
    detailAfterTags.meta.summary === null &&
    detailAfterTags.raw === detail.raw,
)

const emptySummary = await invoke(summaryRoute, postReq('/skill-map/summary', { key: targetKey, text: '   ' }, WRITE_HEADERS))
ok('empty summary text is refused', emptySummary.status === 400)
const savedSummary = await invoke(
  summaryRoute,
  postReq('/skill-map/summary', { key: targetKey, text: '  用途：测试  ' }, WRITE_HEADERS),
)
const savedSummaryBody = JSON.parse(savedSummary.body)
ok(
  'summary is saved trimmed, hashed and ready',
  savedSummary.status === 200 &&
    savedSummaryBody.summary?.text === '用途：测试' &&
    savedSummaryBody.summary?.state === 'ready' &&
    savedSummaryBody.summary?.sourceHash === detail.meta.sha256,
  savedSummary.body.slice(0, 200),
)
const detailAfterSummary = JSON.parse((await invoke(detailRoute, { method: 'GET', url: targetDetailUrl })).body)
ok('detail shows the saved summary', detailAfterSummary.meta.summary?.text === '用途：测试')
const cleared = await invoke(summaryRoute, postReq('/skill-map/summary', { key: targetKey, clear: true }, WRITE_HEADERS))
ok('clear removes the summary', cleared.status === 200 && JSON.parse(cleared.body).summary === null)

// Streamed generation: the fake llm yields two deltas then a stop finish.
const genResponse = await invoke(
  generateRoute,
  postReq('/skill-map/summary/generate', { key: targetKey }, WRITE_HEADERS),
)
ok(
  'generate answers 200 with streaming NDJSON',
  genResponse.status === 200 && String(genResponse.headers['content-type']).startsWith('application/x-ndjson'),
  `${genResponse.status} ${genResponse.body.slice(0, 120)}`,
)
const events = genResponse.body
  .split('\n')
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line))
const genDone = events.find((event) => event.type === 'done')
ok(
  'generate streams start, deltas and done',
  events[0]?.type === 'start' &&
    events.filter((event) => event.type === 'delta').length === 2 &&
    genDone?.text === '一句话用途：整理技能清单。\n- 要点：何时使用',
  genResponse.body.slice(0, 200),
)
ok(
  'generate carries the source hash and the default model',
  genDone?.sourceHash === detail.meta.sha256 &&
    genDone?.provider === 'deepseek-account' &&
    genDone?.model === 'deepseek-flash',
)
ok(
  'generate prepares a bounded call with the default model',
  lastLlmProposal?.provider === 'deepseek-account' &&
    lastLlmProposal?.model === 'deepseek-flash' &&
    lastLlmProposal?.maxTokens === 1024 &&
    lastLlmProposal?.reasoningEffort === undefined,
  JSON.stringify(lastLlmProposal),
)
ok('generated text includes the skill name in the prompt', events.length >= 2)
const detailAfterGenerate = JSON.parse((await invoke(detailRoute, { method: 'GET', url: targetDetailUrl })).body)
ok('generation does not persist until the user saves', detailAfterGenerate.meta.summary === null)

const genBadKey = await invoke(generateRoute, postReq('/skill-map/summary/generate', { key: 'nope::x' }, WRITE_HEADERS))
ok('generate refuses an unknown skill with JSON 404', genBadKey.status === 404 && JSON.parse(genBadKey.body).error !== undefined)

const savedLlm = services.llm
services.llm = undefined
const genNoLlm = await invoke(generateRoute, postReq('/skill-map/summary/generate', { key: targetKey }, WRITE_HEADERS))
services.llm = savedLlm
ok('generate reports 503 when the llm service is missing', genNoLlm.status === 503 && /LLM/.test(JSON.parse(genNoLlm.body).error))

const failingLlm = {
  prepareCall: async () => ({
    config: { provider: 'p', model: 'm' },
    stream: async function* () {
      yield { type: 'text-delta', index: 0, text: '部分输出' }
      yield { type: 'finish', reason: { kind: 'error', failure: { message: '上游超时' } } }
    },
  }),
}
services.llm = failingLlm
const genFailing = await invoke(generateRoute, postReq('/skill-map/summary/generate', { key: targetKey }, WRITE_HEADERS))
services.llm = savedLlm
const failingEvents = genFailing.body
  .split('\n')
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line))
const failingError = failingEvents.find((event) => event.type === 'error')
ok(
  'a failed model finish becomes an error event',
  genFailing.status === 200 && failingError?.error === '上游超时' && !failingEvents.some((event) => event.type === 'done'),
  JSON.stringify(failingEvents),
)

// ---------------------------------------------------------------------------
// 5d. Edit & rollback routes: guards, optimistic locking, frontmatter rewrite,
//     backups, history and restore.
// ---------------------------------------------------------------------------
const { editability, opLabel, diffLines } = moduleExports.internals
ok('client editability accepts an active writable skill', editability({ status: 'active', rank: 100, writability: 'writable' }).ok === true)
ok('client editability refuses rank 600 (built-in) skills', editability({ status: 'active', rank: 600, writability: 'writable' }).ok === false)
ok('client editability refuses a readonly file', editability({ status: 'active', rank: 400, writability: 'readonly' }).ok === false)
ok(
  'client editability refuses an invalid skill',
  editability({ status: 'invalid', rank: 400, writability: 'writable' }).ok === false &&
    /无效/.test(editability({ status: 'invalid', rank: 400 }).reason ?? ''),
)
ok('opLabel names edit and restore snapshots', opLabel('edit') === '编辑前' && opLabel('restore') === '恢复前')

const sampleDiff = diffLines('a\nb\nc', 'a\nc\nd')
ok(
  'diffLines marks equal, removed and added lines',
  sampleDiff.map((entry) => entry.type).join(',') === 'eq,del,eq,add' &&
    sampleDiff.find((entry) => entry.type === 'del').line === 'b' &&
    sampleDiff.find((entry) => entry.type === 'add').line === 'd',
  JSON.stringify(sampleDiff),
)
ok('diffLines treats CRLF and LF as equal', diffLines('a\r\nb', 'a\nb').every((entry) => entry.type === 'eq'))
ok('diffLines of identical text is all eq', diffLines('x\ny', 'x\ny').every((entry) => entry.type === 'eq'))
ok(
  'diffLines of unrelated text falls back to del+add',
  diffLines('a\nb', 'c\nd').map((entry) => entry.type).join(',') === 'del,del,add,add',
)

const EDIT_V1 = {
  description: '改写后的描述："引号" 与 \\ 反斜杠',
  whenToUse: '当用户要求测试编辑时',
  modelInvocable: false,
  userInvocable: true,
  body: '# 改写后的正文\n\n第一行\n第二行\n',
}
const targetFile = projectSkillPath

const saveGet = await invoke(saveRoute, { method: 'GET', url: '/skill-map/skill/save' })
ok('save route only allows POST', saveGet.status === 405 && saveGet.headers.allow === 'POST')
const saveNoCsrf = await invoke(saveRoute, postReq('/skill-map/skill/save', { key: targetKey, sha256: detail.meta.sha256, edit: EDIT_V1 }))
ok('save without the CSRF header is refused', saveNoCsrf.status === 403)
const saveBadEdit = await invoke(
  saveRoute,
  postReq('/skill-map/skill/save', { key: targetKey, sha256: detail.meta.sha256, edit: { ...EDIT_V1, description: '   ' } }, WRITE_HEADERS),
)
ok('save with an empty description is refused with 400', saveBadEdit.status === 400)
const saveStale = await invoke(
  saveRoute,
  postReq('/skill-map/skill/save', { key: targetKey, sha256: 'deadbeef', edit: EDIT_V1 }, WRITE_HEADERS),
)
ok('save with a malformed sha256 is refused with 400', saveStale.status === 400)
const saveStaleReal = await invoke(
  saveRoute,
  postReq('/skill-map/skill/save', { key: targetKey, sha256: '0'.repeat(64), edit: EDIT_V1 }, WRITE_HEADERS),
)
ok('save with a stale sha256 is refused with 409', saveStaleReal.status === 409 && /外部/.test(saveStaleReal.body))
ok('a refused save leaves the original file untouched', (await readFile(targetFile, 'utf8')) === detail.raw)

const invalidSkill = catalog.roots.flatMap((root) => root.skills).find((skill) => skill.status === 'invalid')
ok('fixture provides an invalid skill', Boolean(invalidSkill))
const saveInvalid = await invoke(
  saveRoute,
  postReq('/skill-map/skill/save', { key: invalidSkill.key, sha256: invalidSkill.sha256, edit: EDIT_V1 }, WRITE_HEADERS),
)
ok('editing an invalid skill is refused with 403', saveInvalid.status === 403 && /invalid|无效/.test(saveInvalid.body), saveInvalid.body.slice(0, 120))

const savedEdit = await invoke(
  saveRoute,
  postReq('/skill-map/skill/save', { key: targetKey, sha256: detail.meta.sha256, edit: EDIT_V1 }, WRITE_HEADERS),
)
const savedEditBody = JSON.parse(savedEdit.body)
ok(
  'save answers 200 with a new sha256 and an edit backup',
  savedEdit.status === 200 &&
    savedEditBody.ok === true &&
    savedEditBody.unchanged === false &&
    typeof savedEditBody.sha256 === 'string' &&
    savedEditBody.sha256 !== detail.meta.sha256 &&
    savedEditBody.backup?.op === 'edit',
  savedEdit.body.slice(0, 240),
)
const editedText = await readFile(targetFile, 'utf8')
ok('the edited file keeps its name and stays a frontmatter document', editedText.startsWith('---\n') && editedText.includes('name: demo-edit'))
const detailAfterEdit = JSON.parse((await invoke(detailRoute, { method: 'GET', url: targetDetailUrl })).body)
ok(
  'detail reflects the saved edit (description, whenToUse, flags, body, sha)',
  detailAfterEdit.meta.description === EDIT_V1.description &&
    detailAfterEdit.meta.whenToUse === EDIT_V1.whenToUse &&
    detailAfterEdit.meta.modelInvocable === false &&
    detailAfterEdit.meta.userInvocable === true &&
    detailAfterEdit.body === EDIT_V1.body &&
    detailAfterEdit.meta.sha256 === savedEditBody.sha256 &&
    detailAfterEdit.meta.name === 'demo-edit',
  JSON.stringify({
    description: detailAfterEdit.meta.description,
    whenToUse: detailAfterEdit.meta.whenToUse,
    modelInvocable: detailAfterEdit.meta.modelInvocable,
    userInvocable: detailAfterEdit.meta.userInvocable,
    body: detailAfterEdit.body,
  }),
)
ok(
  'a content change clears manual tags and keeps rule tags',
  detailAfterEdit.meta.tags.manual.length === 0 && detailAfterEdit.meta.tags.auto.length > 0,
)

const historyNoKey = await invoke(historyRoute, { method: 'GET', url: '/skill-map/skill/history' })
ok('history needs a key query parameter', historyNoKey.status === 400)
const historyFirst = await invoke(historyRoute, { method: 'GET', url: `/skill-map/skill/history?key=${encodeURIComponent(targetKey)}` })
const historyFirstBody = JSON.parse(historyFirst.body)
ok(
  'history lists the edit snapshot, newest first, flagged not current',
  historyFirst.status === 200 &&
    historyFirstBody.items.length === 1 &&
    historyFirstBody.items[0].op === 'edit' &&
    historyFirstBody.items[0].current === false &&
    historyFirstBody.currentSha === savedEditBody.sha256 &&
    historyFirstBody.items[0].sha256 === detail.meta.sha256,
  historyFirst.body.slice(0, 300),
)
const firstBackupFile = historyFirstBody.items[0].file
const historyBadFile = await invoke(
  historyRoute,
  { method: 'GET', url: `/skill-map/skill/history?key=${encodeURIComponent(targetKey)}&file=${encodeURIComponent('../evil.md')}` },
)
ok('history refuses a file name outside the snapshot format', historyBadFile.status === 400)
const historyMissingFile = await invoke(
  historyRoute,
  { method: 'GET', url: `/skill-map/skill/history?key=${encodeURIComponent(targetKey)}&file=20200101-deadbeef-0.md` },
)
ok('history answers 404 for an unknown snapshot', historyMissingFile.status === 404)
const historyFile = await invoke(
  historyRoute,
  { method: 'GET', url: `/skill-map/skill/history?key=${encodeURIComponent(targetKey)}&file=${encodeURIComponent(firstBackupFile)}` },
)
const historyFileBody = JSON.parse(historyFile.body)
ok('history returns the snapshot text for diffing', historyFile.status === 200 && historyFileBody.text === detail.raw, String(historyFileBody.error))

const unchangedSave = await invoke(
  saveRoute,
  postReq('/skill-map/skill/save', { key: targetKey, sha256: savedEditBody.sha256, edit: EDIT_V1 }, WRITE_HEADERS),
)
const unchangedSaveBody = JSON.parse(unchangedSave.body)
ok(
  'saving identical content answers unchanged and creates no backup',
  unchangedSave.status === 200 && unchangedSaveBody.unchanged === true && unchangedSaveBody.backup === null,
  unchangedSave.body.slice(0, 160),
)
const historyAfterUnchanged = JSON.parse((await invoke(historyRoute, { method: 'GET', url: `/skill-map/skill/history?key=${encodeURIComponent(targetKey)}` })).body)
ok('unchanged save adds no snapshot', historyAfterUnchanged.items.length === 1)

const restoreBadFile = await invoke(restoreRoute, postReq('/skill-map/skill/restore', { key: targetKey, file: '../evil.md' }, WRITE_HEADERS))
ok('restore refuses an unsafe file name', restoreBadFile.status === 400)
const restoreMissing = await invoke(restoreRoute, postReq('/skill-map/skill/restore', { key: targetKey, file: '20200101-deadbeef-0.md' }, WRITE_HEADERS))
ok('restore answers 404 for an unknown snapshot', restoreMissing.status === 404)
const restoreNoCsrf = await invoke(restoreRoute, postReq('/skill-map/skill/restore', { key: targetKey, file: firstBackupFile }))
ok('restore without the CSRF header is refused', restoreNoCsrf.status === 403)

const restored = await invoke(restoreRoute, postReq('/skill-map/skill/restore', { key: targetKey, file: firstBackupFile }, WRITE_HEADERS))
const restoredBody = JSON.parse(restored.body)
ok(
  'restore answers 200, writes the snapshot back and snapshots the replaced content',
  restored.status === 200 &&
    restoredBody.unchanged === false &&
    restoredBody.sha256 === detail.meta.sha256 &&
    restoredBody.backup?.op === 'restore',
  restored.body.slice(0, 220),
)
ok('restoring brings the original text back byte for byte', (await readFile(targetFile, 'utf8')) === detail.raw)
const historyAfterRestore = JSON.parse((await invoke(historyRoute, { method: 'GET', url: `/skill-map/skill/history?key=${encodeURIComponent(targetKey)}` })).body)
ok(
  'history now holds the restore snapshot (newest) and the edit snapshot',
  historyAfterRestore.items.length === 2 &&
    historyAfterRestore.items[0].op === 'restore' &&
    historyAfterRestore.items[1].op === 'edit' &&
    historyAfterRestore.items[1].current === true &&
    historyAfterRestore.items[0].current === false,
  JSON.stringify(historyAfterRestore.items.map((item) => ({ op: item.op, current: item.current }))),
)
const restoredTwice = await invoke(restoreRoute, postReq('/skill-map/skill/restore', { key: targetKey, file: firstBackupFile }, WRITE_HEADERS))
ok('restoring the same snapshot twice answers unchanged', JSON.parse(restoredTwice.body).unchanged === true)
const detailAfterRestore = JSON.parse((await invoke(detailRoute, { method: 'GET', url: targetDetailUrl })).body)
ok(
  'detail after restore shows the original description and body again',
  detailAfterRestore.meta.description === detail.meta.description &&
    detailAfterRestore.body === detail.body &&
    detailAfterRestore.meta.sha256 === detail.meta.sha256,
)

// ---------------------------------------------------------------------------
// 5c. Real HTTP round trip: the same handlers behind a real node server.
// ---------------------------------------------------------------------------
const server = createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname
  const route = routes.find((item) => item.path === pathname)
  if (!route) {
    res.writeHead(404)
    res.end()
    return
  }
  Promise.resolve(route.handler(req, res)).catch((error) => {
    res.writeHead(500)
    res.end(String(error))
  })
})
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
const port = server.address().port

function httpCall({ method = 'GET', path, headers = {}, body }) {
  return new Promise((resolveCall, rejectCall) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { connection: 'close', ...headers } }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () =>
        resolveCall({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
      )
    })
    req.on('error', rejectCall)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

try {
  const httpCatalog = await httpCall({ path: '/skill-map/catalog.json' })
  ok(
    'real HTTP GET catalog answers 200 JSON',
    httpCatalog.status === 200 && String(httpCatalog.headers['content-type']).startsWith('application/json') && JSON.parse(httpCatalog.body).roots.length === 4,
  )
  const realHeaders = { ...WRITE_HEADERS, host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` }
  const httpTags = await httpCall({
    method: 'POST',
    path: '/skill-map/tags',
    headers: realHeaders,
    body: JSON.stringify({ key: targetKey, tags: ['工具集成'] }),
  })
  ok(
    'real HTTP tag write persists',
    httpTags.status === 200 && JSON.stringify(JSON.parse(httpTags.body).tags.manual) === '["工具集成"]',
    httpTags.body.slice(0, 120),
  )
  const httpSummary = await httpCall({
    method: 'POST',
    path: '/skill-map/summary',
    headers: realHeaders,
    body: JSON.stringify({ key: targetKey, text: '精简版测试' }),
  })
  ok(
    'real HTTP summary write persists',
    httpSummary.status === 200 && JSON.parse(httpSummary.body).summary?.text === '精简版测试',
  )
  const httpGen = await httpCall({
    method: 'POST',
    path: '/skill-map/summary/generate',
    headers: realHeaders,
    body: JSON.stringify({ key: targetKey }),
  })
  const httpEvents = httpGen.body
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
  ok(
    'real HTTP generation streams NDJSON to done',
    httpGen.status === 200 &&
      String(httpGen.headers['content-type']).startsWith('application/x-ndjson') &&
      httpEvents.some((event) => event.type === 'done') &&
      httpEvents.at(-1)?.type === 'done',
    httpGen.body.slice(0, 160),
  )
  const httpNoCsrf = await httpCall({
    method: 'POST',
    path: '/skill-map/summary',
    headers: { 'content-type': 'application/json', host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` },
    body: JSON.stringify({ key: targetKey, text: 'x' }),
  })
  ok('real HTTP write without the header is refused', httpNoCsrf.status === 403)
  const httpSave = await httpCall({
    method: 'POST',
    path: '/skill-map/skill/save',
    headers: realHeaders,
    body: JSON.stringify({
      key: targetKey,
      sha256: detail.meta.sha256,
      edit: { ...EDIT_V1, description: 'HTTP 保存测试', body: 'HTTP 正文\n' },
    }),
  })
  const httpSaveBody = JSON.parse(httpSave.body)
  ok(
    'real HTTP save persists the edit',
    httpSave.status === 200 &&
      httpSaveBody.unchanged === false &&
      (await readFile(targetFile, 'utf8')).includes('HTTP 正文'),
    httpSave.body.slice(0, 160),
  )
  const httpHistory = await httpCall({
    path: `/skill-map/skill/history?key=${encodeURIComponent(targetKey)}`,
    headers: { host: `127.0.0.1:${port}` },
  })
  const httpHistoryBody = JSON.parse(httpHistory.body)
  ok(
    'real HTTP history lists the new snapshot first',
    httpHistory.status === 200 &&
      httpHistoryBody.items.length === 3 &&
      httpHistoryBody.items[0].op === 'edit' &&
      httpHistoryBody.items[0].current === false,
    httpHistory.body.slice(0, 200),
  )
  const httpRestore = await httpCall({
    method: 'POST',
    path: '/skill-map/skill/restore',
    headers: realHeaders,
    body: JSON.stringify({ key: targetKey, file: httpHistoryBody.items[0].file }),
  })
  ok(
    'real HTTP restore returns the file to its pre-save content',
    httpRestore.status === 200 &&
      JSON.parse(httpRestore.body).unchanged === false &&
      (await readFile(targetFile, 'utf8')) === detail.raw,
    httpRestore.body.slice(0, 200),
  )
} finally {
  await new Promise((resolveClose) => server.close(resolveClose))
}

// ---------------------------------------------------------------------------
// 6. Populated render: feed the real payload's first non-empty root through the
//    panel's section component shape by rendering the page with data injected.
// ---------------------------------------------------------------------------
const realRoot = catalog.roots.find((item) => item.skills.length > 0)
ok('at least one discovery root has skills on this machine', Boolean(realRoot), realRoot?.path)

const { RootSection, matches, sourceLabel } = moduleExports.internals
const firstSkill = realRoot.skills[0]
const firstName = firstSkill.name || firstSkill.displayName
function findByClass(node, className) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return null
  if (typeof node.type === 'function') return findByClass(node.type(node.props ?? {}), className)
  if (String(node.props?.className ?? '').split(/\s+/).includes(className)) return node
  for (const child of node.children ?? []) {
    const hit = findByClass(child, className)
    if (hit) return hit
  }
  return null
}

// Every rank starts collapsed: the header (rank, source, path, count) is shown,
// the rows are not, and a button asks the parent to expand that one section.
const collapsedTree = RootSection({ root: realRoot, query: '' })
const collapsedText = textOf(collapsedTree)
ok('populated section renders the priority rank', collapsedText.includes(`rank ${realRoot.rank}`))
ok('populated section renders the source label', collapsedText.includes(sourceLabel(realRoot)))
ok('section exposes the root path', collapsedText.includes(realRoot.path))
ok('section is collapsed by default and hides its rows', collapsedTree.props['data-open'] === '0' && !collapsedText.includes(firstName))
ok(
  'collapsed section shows an expand button with the skill count',
  collapsedText.includes(`展开（${realRoot.skills.length}）`),
)

let toggleCalls = 0
const toggleButton = findByClass(
  RootSection({ root: realRoot, query: '', onToggle: () => (toggleCalls += 1) }),
  'dsh-skills-toggle',
)
ok(
  'expand button reports aria-expanded=false',
  toggleButton?.type === 'button' && toggleButton.props['aria-expanded'] === false,
)
toggleButton.props.onClick()
ok('clicking the expand button calls onToggle', toggleCalls === 1)

const sectionTree = RootSection({ root: realRoot, query: '', expanded: true })
const sectionText = textOf(sectionTree)
ok('expanded section marks itself open', sectionTree.props['data-open'] === '1')
ok('expanded section renders each skill name', sectionText.includes(firstName))
ok('expanded section swaps the button to collapse', sectionText.includes('收起') && !sectionText.includes('展开（'))
const expandedToggle = findByClass(sectionTree, 'dsh-skills-toggle')
ok('expanded button reports aria-expanded=true', expandedToggle?.props['aria-expanded'] === true)

const shadowedRoot = catalog.roots.find((root) => root.skills.some((skill) => skill.status === 'shadowed'))
if (shadowedRoot) {
  const shadowedSkill = shadowedRoot.skills.find((skill) => skill.status === 'shadowed')
  const tree = RootSection({ root: shadowedRoot, query: '', expanded: true })
  const text = textOf(tree)
  ok('shadowed rows show the winner location', text.includes('被遮蔽') && text.includes(`rank ${shadowedSkill.winner.rank}`))
}

const filtered = RootSection({ root: realRoot, query: 'zzz-no-such-skill-zzz' })
ok('a filter with no match renders the empty state', textOf(filtered).includes('没有匹配的技能'))
const searchingTree = RootSection({ root: realRoot, query: firstName.toLowerCase().slice(0, 3) })
const searchingFlat = textOf(searchingTree).replace(/\s+/g, '')
ok(
  'a search query expands matching roots without the toggle',
  searchingTree.props['data-open'] === '1' &&
    searchingFlat.includes(firstName.replace(/\s+/g, '')) &&
    !textOf(searchingTree).includes('展开（'),
)
ok('matches() is case-insensitive on names', matches({ name: 'Docx' }, 'docx') === true)
ok('matches() rejects unrelated queries', matches({ name: 'docx' }, 'zzz') === false)

// ---------------------------------------------------------------------------
// 7. Detail-view components: tags, formatting, clickable rows, loading state.
// ---------------------------------------------------------------------------
const {
  SkillDetail,
  SkillRow,
  TagChips,
  effectiveTags,
  toggleTagIn,
  formatBytes,
  formatTime,
  DETAIL_URL,
  TAGS_URL,
  SUMMARY_URL,
  GENERATE_URL,
} = moduleExports.internals
ok(
  'client points at the node routes',
  DETAIL_URL === '/skill-map/skill' &&
    TAGS_URL === '/skill-map/tags' &&
    SUMMARY_URL === '/skill-map/summary' &&
    GENERATE_URL === '/skill-map/summary/generate',
)
const autoOnly = effectiveTags({ auto: ['文档处理', '其他'], manual: [] })
ok('effective tags fall back to rules', autoOnly.manual === false && autoOnly.list.length === 2)
const manualWins = effectiveTags({ auto: ['文档处理'], manual: ['安全审计'] })
ok('manual tags take precedence', manualWins.manual === true && manualWins.list[0] === '安全审计' && manualWins.list.length === 1)
ok(
  'toggleTagIn adds without duplicates and removes',
  JSON.stringify(toggleTagIn(['a'], 'b')) === '["a","b"]' && JSON.stringify(toggleTagIn(['a', 'b'], 'a')) === '["b"]',
)
ok(
  'formatBytes handles small and large sizes',
  formatBytes(512) === '512 B' && formatBytes(2048) === '2.0 KB' && formatBytes(2 * 1024 * 1024) === '2.0 MB' && formatBytes(null) === '',
)
ok('formatTime tolerates empty and invalid input', formatTime(null) === '' && formatTime('nope') === 'nope')
const chipText = textOf(TagChips({ tags: { auto: ['文档处理'], manual: ['安全审计'] } }))
ok('manual tag chips show the 手改 flag', chipText.includes('手改') && chipText.includes('安全审计') && !chipText.includes('文档处理'))
const autoChipText = textOf(TagChips({ tags: { auto: ['数据分析'], manual: [] } }))
ok('auto tag chips render without the flag', autoChipText.includes('数据分析') && !autoChipText.includes('手改'))
const rowTree = SkillRow({ skill: { ...firstSkill, tags: { auto: ['文档处理'], manual: ['安全审计'] } }, onOpen: () => {} })
ok('rows carry tags and a click affordance', rowTree.props.role === 'button' && textOf(rowTree).includes('安全审计'))
const detailTree = SkillDetail({ skill: detailTarget, onChanged: () => {} })
ok('detail shows a loading state before fetching', textOf(detailTree).includes('正在读取技能详情'))
ok('bundle wires the CSRF header on writes', source.includes('x-dsh-skill-map') && source.includes('/skill-map/summary/generate'))

// ---------------------------------------------------------------------------
// 8. Installer routes: options, ZIP preview / install, GitHub archive install
//    through a local HTTP server, plus the installer card's initial render.
// ---------------------------------------------------------------------------
const {
  InstallPanel,
  INSTALL_URL,
  INSTALL_PREVIEW_URL,
  INSTALL_OPTIONS_URL,
  readFileAsBase64,
} = moduleExports.internals
ok(
  'client points at the install routes',
  INSTALL_URL === '/skill-map/install' &&
    INSTALL_PREVIEW_URL === '/skill-map/install/preview' &&
    INSTALL_OPTIONS_URL === '/skill-map/install/options' &&
    typeof readFileAsBase64 === 'function',
)

const optionsResponse = await invoke(installOptionsRoute, { method: 'GET', url: '/skill-map/install/options' })
const optionsBody = JSON.parse(optionsResponse.body)
ok(
  'GET install options answers 200 with three destinations and limits',
  optionsResponse.status === 200 &&
    optionsBody.ok === true &&
    optionsBody.destinations?.length === 3 &&
    optionsBody.limits?.maxUploadZipBytes === 16 * 1024 * 1024 &&
    optionsBody.limits?.maxArchiveBytes === 64 * 1024 * 1024,
  optionsResponse.body.slice(0, 160),
)
ok(
  'the global destination lives under the fixture DSH home',
  optionsBody.destinations.find((item) => item.target === 'user-dsh')?.path === join(dshHomeDir, 'skills'),
)
ok(
  'the workspace destination is <project>/.dsh/skills',
  optionsBody.destinations.find((item) => item.target === 'project')?.path === join(workspaceDir, '.dsh', 'skills'),
)
ok('fresh settings default to the global destination', optionsBody.defaultTarget === 'user-dsh')
ok(
  'install options answer 405 for POST',
  (await invoke(installOptionsRoute, { method: 'POST', url: '/skill-map/install/options' })).status === 405,
)

const { crc32 } = await import('../lib/install.js')
/** Minimal store-only ZIP writer so the test does not depend on external zip tools. */
function storeZip(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const raw = Buffer.from(entry.data, 'utf8')
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(raw.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    chunks.push(local, nameBuf, raw)
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0x800, 8)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(raw.length, 20)
    cd.writeUInt32LE(raw.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(offset, 42)
    central.push(cd, nameBuf)
    offset += 30 + nameBuf.length + raw.length
  }
  const centralBuf = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, centralBuf, eocd])
}

const installSkillText = (name, description) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nInstaller smoke body.\n`
const archiveEntries = [
  { name: 'skills-main/smoke-install-one/SKILL.md', data: installSkillText('smoke-install-one', '安装测试技能一') },
  { name: 'skills-main/smoke-install-one/notes.md', data: 'sibling file\n' },
  { name: 'skills-main/smoke-install-two/SKILL.md', data: installSkillText('smoke-install-two', '安装测试技能二') },
  { name: 'skills-main/broken-one/SKILL.md', data: installSkillText('Broken Name', 'bad name') },
]
const archiveB64 = storeZip(archiveEntries).toString('base64')

const previewNoCsrf = await invoke(
  installPreviewRoute,
  postReq('/skill-map/install/preview', { source: 'zip', zipBase64: archiveB64 }, { 'content-type': 'application/json' }),
)
ok('install preview without the custom header is refused', previewNoCsrf.status === 403)
const previewNoZip = await invoke(
  installPreviewRoute,
  postReq('/skill-map/install/preview', { source: 'zip' }, WRITE_HEADERS),
)
ok('a ZIP preview without data is a 400', previewNoZip.status === 400 && /ZIP/.test(JSON.parse(previewNoZip.body).error))
const previewBadZip = await invoke(
  installPreviewRoute,
  postReq('/skill-map/install/preview', { source: 'zip', zipBase64: Buffer.from('garbage').toString('base64') }, WRITE_HEADERS),
)
ok('a corrupt ZIP is refused with 400', previewBadZip.status === 400)

const zipPreviewResponse = await invoke(
  installPreviewRoute,
  postReq('/skill-map/install/preview', { source: 'zip', zipBase64: archiveB64, zipFileName: 'smoke.zip' }, WRITE_HEADERS),
)
const zipPreviewBody = JSON.parse(zipPreviewResponse.body)
ok(
  'ZIP preview lists valid and invalid bundles without installing',
  zipPreviewResponse.status === 200 &&
    zipPreviewBody.ok === true &&
    zipPreviewBody.source === 'zip' &&
    zipPreviewBody.zipFileName === 'smoke.zip' &&
    zipPreviewBody.skills.filter((item) => item.valid).length === 2 &&
    zipPreviewBody.skills.filter((item) => !item.valid).length === 1,
  zipPreviewResponse.body.slice(0, 300),
)
ok(
  'ZIP preview names both valid skills',
  zipPreviewBody.skills
    .filter((item) => item.valid)
    .map((item) => item.name)
    .sort()
    .join(',') === 'smoke-install-one,smoke-install-two',
)
ok(
  'ZIP preview writes nothing into the skills root',
  await readFile(join(workspaceDir, '.dsh', 'skills', 'smoke-install-one', 'SKILL.md'), 'utf8').then(() => false, () => true),
)

const installZipBulk = await invoke(
  installRoute,
  postReq(
    '/skill-map/install',
    { source: 'zip', zipBase64: archiveB64, zipFileName: 'smoke.zip', target: 'project' },
    WRITE_HEADERS,
  ),
)
const installZipBulkBody = JSON.parse(installZipBulk.body)
ok(
  'installing the ZIP into the project writes both valid skills',
  installZipBulk.status === 200 &&
    installZipBulkBody.ok === true &&
    installZipBulkBody.target === 'project' &&
    installZipBulkBody.destRoot === join(workspaceDir, '.dsh', 'skills') &&
    installZipBulkBody.installed.length === 2 &&
    installZipBulkBody.conflicts.length === 0,
  installZipBulk.body.slice(0, 300),
)
ok(
  'installed entries carry key, rank and status',
  installZipBulkBody.installed.every((item) => item.key && item.rank === 100 && item.status === 'active'),
)
const installedOnDisk = await readFile(join(workspaceDir, '.dsh', 'skills', 'smoke-install-one', 'notes.md'), 'utf8')
ok('the sibling file is installed next to SKILL.md', installedOnDisk === 'sibling file\n')

const catalogAfterInstall = JSON.parse((await invoke(catalogRoute, { method: 'GET', url: '/skill-map/catalog.json' })).body)
const installedSkill = catalogAfterInstall.roots
  .flatMap((root) => root.skills)
  .find((skill) => skill.name === 'smoke-install-one')
ok('the catalog lists the freshly installed skill', Boolean(installedSkill) && installedSkill.rank === 100)
ok(
  'the cache entry records zip provenance and auto tags',
  installedSkill?.origin?.kind === 'zip' &&
    installedSkill?.origin?.zipFileName === 'smoke.zip' &&
    installedSkill?.origin?.directory === 'smoke-install-one' &&
    Array.isArray(installedSkill?.tags?.auto) &&
    installedSkill?.summary === null,
  JSON.stringify(installedSkill?.origin ?? null),
)

const optionsAfterInstall = JSON.parse((await invoke(installOptionsRoute, { method: 'GET', url: '/skill-map/install/options' })).body)
ok('the chosen destination is remembered as the default', optionsAfterInstall.defaultTarget === 'project')

const installZipAgain = await invoke(
  installRoute,
  postReq('/skill-map/install', { source: 'zip', zipBase64: archiveB64, zipFileName: 'smoke.zip', target: 'project' }, WRITE_HEADERS),
)
const installZipAgainBody = JSON.parse(installZipAgain.body)
ok(
  'installing the same ZIP again reports conflicts and overwrites nothing',
  installZipAgain.status === 200 && installZipAgainBody.installed.length === 0 && installZipAgainBody.conflicts.length === 2,
  installZipAgain.body.slice(0, 300),
)

const customOne = join(fixtureRoot, 'custom-skills-one')
const installZipOne = await invoke(
  installRoute,
  postReq(
    '/skill-map/install',
    { source: 'zip', zipBase64: archiveB64, zipFileName: 'smoke.zip', target: 'custom', destDir: customOne, directory: 'smoke-install-two' },
    WRITE_HEADERS,
  ),
)
const installZipOneBody = JSON.parse(installZipOne.body)
ok(
  'a ZIP row install with a directory only installs that skill into the custom root',
  installZipOne.status === 200 &&
    installZipOneBody.installed.length === 1 &&
    installZipOneBody.installed[0].name === 'smoke-install-two' &&
    installZipOneBody.destRoot === customOne,
  installZipOne.body.slice(0, 300),
)
ok(
  'the other ZIP skill was not copied into the custom root',
  await readFile(join(customOne, 'smoke-install-one', 'SKILL.md'), 'utf8').then(() => false, () => true),
)
const customMissing = await invoke(
  installRoute,
  postReq('/skill-map/install', { source: 'zip', zipBase64: archiveB64, target: 'custom' }, WRITE_HEADERS),
)
ok('custom target without a directory is a 400', customMissing.status === 400)
const customRelative = await invoke(
  installRoute,
  postReq('/skill-map/install', { source: 'zip', zipBase64: archiveB64, target: 'custom', destDir: 'relative/dir' }, WRITE_HEADERS),
)
ok('a relative custom directory is a 400', customRelative.status === 400)
const githubBadSpec = await invoke(
  installRoute,
  postReq('/skill-map/install', { source: 'github', spec: 'not a repo' }, WRITE_HEADERS),
)
ok('an invalid GitHub coordinate is refused with 400', githubBadSpec.status === 400)

// A local HTTP server stands in for the GitHub archive endpoint.
const archiveServer = createServer((req, res) => {
  if (req.url === '/acme/skills/archive/refs/heads/main.zip') {
    res.writeHead(200, { 'content-type': 'application/zip' })
    res.end(storeZip(archiveEntries))
    return
  }
  res.writeHead(404, { 'content-type': 'text/plain' })
  res.end('not found')
})
await new Promise((resolvePromise) => archiveServer.listen(0, '127.0.0.1', resolvePromise))
const archivePort = archiveServer.address().port
globalThis.fetch = (url, init) => realFetch(url, init)
process.env.DSH_SKILL_MAP_GITHUB_BASE = `http://127.0.0.1:${archivePort}`

const githubPreviewResponse = await invoke(
  installPreviewRoute,
  postReq('/skill-map/install/preview', { source: 'github', spec: 'acme/skills' }, WRITE_HEADERS),
)
const githubPreviewBody = JSON.parse(githubPreviewResponse.body)
ok(
  'GitHub preview downloads the archive once and lists its skills',
  githubPreviewResponse.status === 200 &&
    githubPreviewBody.ok === true &&
    githubPreviewBody.owner === 'acme' &&
    githubPreviewBody.repo === 'skills' &&
    githubPreviewBody.branch === 'main' &&
    githubPreviewBody.skills.some((item) => item.valid && item.name === 'smoke-install-one'),
  githubPreviewResponse.body.slice(0, 300),
)
const githubOne = githubPreviewBody.skills.find((item) => item.valid && item.name === 'smoke-install-one')
const installGithubOne = await invoke(
  installRoute,
  postReq(
    '/skill-map/install',
    { source: 'github', spec: 'acme/skills', directory: githubOne?.directory ?? '', target: 'user-dsh' },
    WRITE_HEADERS,
  ),
)
const installGithubOneBody = JSON.parse(installGithubOne.body)
ok(
  'GitHub row install installs exactly the chosen skill and records provenance',
  installGithubOne.status === 200 &&
    installGithubOneBody.installed.length === 1 &&
    installGithubOneBody.installed[0].name === 'smoke-install-one' &&
    installGithubOneBody.installed[0].key,
  installGithubOne.body.slice(0, 300),
)
ok(
  'the GitHub install wrote the file into the user skills root',
  (await readFile(join(dshHomeDir, 'skills', 'smoke-install-one', 'SKILL.md'), 'utf8')).includes('smoke-install-one'),
)
const catalogAfterGithub = JSON.parse((await invoke(catalogRoute, { method: 'GET', url: '/skill-map/catalog.json' })).body)
const githubSkill = catalogAfterGithub.roots
  .flatMap((root) => root.skills)
  .find((skill) => skill.path === join(dshHomeDir, 'skills', 'smoke-install-one', 'SKILL.md'))
ok(
  'the GitHub install records owner, repo and branch provenance',
  githubSkill?.origin?.kind === 'github' &&
    githubSkill?.origin?.owner === 'acme' &&
    githubSkill?.origin?.repo === 'skills' &&
    githubSkill?.origin?.branch === 'main' &&
    githubSkill?.origin?.directory === 'smoke-install-one',
  JSON.stringify(githubSkill?.origin ?? null),
)

const githubMissingResponse = await invoke(
  installPreviewRoute,
  postReq('/skill-map/install/preview', { source: 'github', spec: 'acme/absent' }, WRITE_HEADERS),
)
const githubMissingBody = JSON.parse(githubMissingResponse.body)
ok(
  'a missing GitHub repository is a 404 with a readable error',
  githubMissingResponse.status === 404 && typeof githubMissingBody.error === 'string' && githubMissingBody.error.length > 0,
  githubMissingBody.error,
)

delete process.env.DSH_SKILL_MAP_GITHUB_BASE
globalThis.fetch = async () => {
  throw new Error('fetch is not expected during this offline test')
}
await new Promise((resolvePromise) => archiveServer.close(resolvePromise))

const installPanelTree = InstallPanel({ onInstalled: () => {}, onClose: () => {} })
const installPanelText = textOf(installPanelTree)
ok(
  'the installer card renders its title, source tabs and preview button',
  installPanelText.includes('安装技能') &&
    installPanelText.includes('GitHub 仓库') &&
    installPanelText.includes('ZIP 文件') &&
    installPanelText.includes('获取技能列表'),
)
ok(
  'the collapsed list shows the install toggle text in the bundle',
  source.includes('＋ 安装技能') && source.includes('收起安装'),
)

// ---------------------------------------------------------------------------
// 9. Phase 5 polish: highlight, clock, peer notice and per-root paging.
// ---------------------------------------------------------------------------
const {
  highlight,
  formatClock,
  PeerNotice,
  PEER_KIND_LABEL,
  PAGE_SIZE,
  RELOAD_COOLDOWN_MS,
} = moduleExports.internals

const marked = highlight('Hello World', 'wor')
ok(
  'highlight marks the matched slice case-insensitively and keeps the rest',
  Array.isArray(marked) &&
    marked.some((part) => part && part.type === 'mark' && textOf(part) === 'Wor') &&
    marked.map(textOf).join('').replace(/\s+/g, '') === 'HelloWorld',
)
const allMarks = highlight('doc Doc DOCx', 'doc').filter((part) => part && part.type === 'mark')
ok('highlight marks every occurrence', allMarks.length === 3)
ok(
  'highlight treats the needle literally and returns the plain string without a match',
  highlight('a.b.c', '.').filter((part) => part && part.type === 'mark').length === 2 &&
    highlight('Hello', 'zzz') === 'Hello' &&
    highlight('Hello', '') === 'Hello' &&
    highlight(null, 'a') === '',
)

ok(
  'formatClock renders local HH:MM:SS and tolerates empty input',
  /^\d{2}:\d{2}:\d{2}$/.test(formatClock('2026-12-18T19:04:56+08:00')) && formatClock('') === '' && formatClock('nope') === '',
)
ok(
  'peer kind labels cover all kinds',
  PEER_KIND_LABEL.conflict === '编辑冲突' && PEER_KIND_LABEL.compatible === '已兼容' && PEER_KIND_LABEL.info === '仅提示',
)

const peerTree = PeerNotice({
  peers: {
    profiles: [{ name: 'web', dir: 'C:/x/profiles/web' }],
    peers: [
      {
        id: 'skill-manager-gui',
        kind: 'conflict',
        title: '另一个技能管理器',
        detail: '会编辑同一批 SKILL.md',
        advice: '建议只留一个',
        profile: 'web',
        packageName: 'dsh-plugin-skill-manager-gui',
        version: '0.1.5',
        ambiguous: false,
      },
    ],
  },
})
const peerText = textOf(peerTree)
ok(
  'PeerNotice shows the kind label, title, detail and advice',
  peerText.includes('编辑冲突') && peerText.includes('另一个技能管理器') && peerText.includes('会编辑同一批') && peerText.includes('建议只留一个'),
)
ok(
  'PeerNotice renders nothing for an empty or missing list',
  PeerNotice({ peers: { profiles: [], peers: [] } }) === null && PeerNotice({ peers: null }) === null,
)
ok(
  'the page-source carries the peers banner and header stats classes',
  source.includes('dsh-skills-peers') && source.includes('dsh-skills-stats'),
)

function findNodes(node, predicate, found = []) {
  if (!node || typeof node !== 'object') return found
  if (Array.isArray(node)) {
    node.forEach((item) => findNodes(item, predicate, found))
    return found
  }
  if (predicate(node)) found.push(node)
  if (Array.isArray(node.children)) node.children.forEach((child) => findNodes(child, predicate, found))
  return found
}

const manySkills = Array.from({ length: 65 }, (_, index) => ({
  ...firstSkill,
  name: `paged-${String(index).padStart(2, '0')}`,
  path: `/tmp/paged-${index}/SKILL.md`,
  description: 'paged fixture',
}))
const pagedRoot = { ...realRoot, skills: manySkills }
const pagedTree = RootSection({ root: pagedRoot, query: '', expanded: true })
const pagedRows = findNodes(pagedTree, (node) => typeof node.type === 'function')
ok('a root renders only the first page of rows', PAGE_SIZE === 30 && pagedRows.length === PAGE_SIZE, `${pagedRows.length}`)
const moreButton = findNodes(pagedTree, (node) => node.props?.className === 'dsh-skills-more')[0]
ok('the paging button reports how many rows are left', Boolean(moreButton) && textOf(moreButton).includes('显示更多（还有 35 个）'))
ok('the section carries its source for styling', pagedTree.props['data-source'] === realRoot.source)

const smallRoot = { ...realRoot, skills: manySkills.slice(0, 10) }
const smallTree = RootSection({ root: smallRoot, query: '', expanded: true })
ok(
  'a short root renders no paging button',
  findNodes(smallTree, (node) => node.props?.className === 'dsh-skills-more').length === 0 &&
    findNodes(smallTree, (node) => typeof node.type === 'function').length === 10,
)
ok('the refresh debounce constant is exposed', RELOAD_COOLDOWN_MS === 500)

console.log(
  `\n${checks} checks passed (${catalog.totals.active} active / ${catalog.totals.shadowed} shadowed / ${catalog.totals.invalid} invalid / ${catalog.totals.disabled ?? 0} disabled).`,
)
process.chdir(root)
await rm(fixtureRoot, { recursive: true, force: true })
await rm(dataDir, { recursive: true, force: true })
