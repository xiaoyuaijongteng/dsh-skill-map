/**
 * Pure skill-inventory scanner for DeepSeek Harness.
 *
 * Mirrors the discovery rules documented for @deepseek-ai/dsh-skill-filesystem:
 *   rank 100  <project>/.dsh/skills
 *   rank 200  <project>/.agents/skills
 *   rank 300  customSkillDirs
 *   rank 400  <dshHome>/skills
 *   rank 500  <agentsHome>/skills
 *
 * Only immediate children are recognized: `<name>/SKILL.md` bundles and
 * `<name>.md` flat files. Lower rank wins a name collision.
 *
 * No dependency on any @deepseek-ai package: the raw JSON Schemas used by
 * lib/index.js were produced once by the real dsh-tools compiler.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'

/** Discovery roots in the order the filesystem provider reports them. */
export const ROOT_SPECS = [
  { rank: 100, source: 'project-dsh', scope: 'project', sub: ['.dsh', 'skills'] },
  { rank: 200, source: 'project-agents', scope: 'project', sub: ['.agents', 'skills'] },
  { rank: 300, source: 'custom', scope: 'custom', sub: null },
  { rank: 400, source: 'user-dsh', scope: 'dshHome', sub: ['skills'] },
  { rank: 500, source: 'user-agents', scope: 'agentsHome', sub: ['skills'] },
]

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_FILE_BYTES = 512 * 1024

/** Walk up from `start` to the nearest ancestor containing `.git`, like the provider. */
export function findProjectRoot(start) {
  let dir = resolve(start)
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** Resolve every discovery root for one lookup. */
export function resolveRoots({ cwd, dshHome, agentsHome, customDirs = [] } = {}) {
  const workdir = resolve(cwd ?? process.cwd())
  const projectRoot = findProjectRoot(workdir) ?? workdir
  const home = dshHome ?? process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const agents = agentsHome ?? process.env.DSH_AGENTS_HOME ?? join(homedir(), '.agents')

  const anchors = { project: projectRoot, dshHome: home, agentsHome: agents }
  const roots = []
  for (const spec of ROOT_SPECS) {
    if (spec.scope === 'custom') continue
    roots.push({
      rank: spec.rank,
      source: spec.source,
      path: join(anchors[spec.scope], ...spec.sub),
    })
  }
  for (const dir of customDirs) {
    roots.push({ rank: 300, source: 'custom', path: resolve(dir) })
  }
  return {
    cwd: workdir,
    projectRoot,
    dshHome: home,
    agentsHome: agents,
    roots: roots
      .map((root) => ({ ...root, exists: existsSync(root.path) }))
      .sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path)),
  }
}

function stripQuotes(raw) {
  if (raw.length >= 2) {
    const first = raw[0]
    const last = raw[raw.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      const inner = raw.slice(1, -1)
      if (first === '"') {
        const escapes = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', '/': '/' }
        return inner.replace(/\\(["\\/nrt])/g, (_match, code) => escapes[code])
      }
      return inner.replace(/''/g, "'")
    }
  }
  return raw
}

/**
 * Parse the leading `---` block of a SKILL.md file.
 * Handles plain, quoted, and block (`|`, `>`) scalars; ignores nesting.
 */
export function parseFrontmatter(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '')
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src)
  if (!match) return { ok: false, reason: '没有 YAML frontmatter（文件首行必须是 ---）' }

  const lines = match[1].split(/\r?\n/)
  const attrs = {}
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim() || /^\s*#/.test(line)) {
      index += 1
      continue
    }
    const kv = /^([A-Za-z_][\w.-]*)\s*:\s*(.*)$/.exec(line)
    if (!kv) {
      index += 1
      continue
    }
    const key = kv[1]
    const raw = kv[2].trim()
    index += 1

    const block = /^([|>])([+-]?)\s*$/.exec(raw)
    if (block) {
      const collected = []
      for (; index < lines.length; index += 1) {
        const current = lines[index]
        if (current.trim() === '') {
          collected.push('')
          continue
        }
        if (/^\S/.test(current)) break
        collected.push(current.replace(/^\s{1,4}/, ''))
      }
      const joined =
        block[1] === '|'
          ? collected.join('\n').replace(/\n+$/, '')
          : collected.join(' ').replace(/\s+/g, ' ').trim()
      attrs[key] = joined
      continue
    }
    attrs[key] = stripQuotes(raw)
  }
  // `body` is everything after the closing `---` line, verbatim.
  return { ok: true, attrs, body: src.slice(match[0].length) }
}

function parseInvocationFlag(raw) {
  if (raw === undefined || raw === '') return { ok: true, value: undefined }
  const value = String(raw).trim().toLowerCase()
  if (['true', 'yes', 'on', '1'].includes(value)) return { ok: true, value: true }
  if (['false', 'no', 'off', '0'].includes(value)) return { ok: true, value: false }
  return { ok: false }
}

/**
 * Read and validate one candidate file. Mirrors the provider's drop rules so an
 * invalid file can be reported instead of silently disappearing.
 */
async function readCandidate({ root, kind, dirName, skillPath, disabled = false }) {
  const base = {
    name: null,
    displayName: dirName,
    kind,
    rank: root.rank,
    source: root.source,
    path: skillPath,
    bundleDir: kind === 'bundle' ? dirname(skillPath) : dirname(skillPath),
    description: '',
    status: 'invalid',
    reason: null,
    disabled,
    sha256: null,
    mtimeMs: null,
    size: null,
  }
  let info
  try {
    info = await stat(skillPath)
  } catch {
    return { ...base, reason: '文件无法访问（可能是断开的符号链接）' }
  }
  if (!info.isFile()) return { ...base, reason: '不是普通文件' }
  if (info.size > MAX_FILE_BYTES) {
    return { ...base, reason: `文件过大（${Math.round(info.size / 1024)} KB，上限 ${MAX_FILE_BYTES / 1024} KB）` }
  }
  base.mtimeMs = info.mtimeMs
  base.size = info.size

  let raw
  try {
    raw = await readFile(skillPath)
  } catch (error) {
    return { ...base, reason: `读取失败：${error.message}` }
  }
  const text = raw.toString('utf8')
  base.sha256 = createHash('sha256').update(raw).digest('hex')

  const front = parseFrontmatter(text)
  if (!front.ok) return { ...base, reason: front.reason }

  const attrs = front.attrs
  const declared = (attrs.name ?? '').trim()
  const description = String(attrs.description ?? '').trim()

  if (!declared) return { ...base, reason: 'frontmatter 缺少 name' }
  if (!NAME_RE.test(declared)) {
    return { ...base, name: declared, reason: `name "${declared}" 不是合法的 kebab-case（小写字母、数字、单个连字符）` }
  }
  if (!description) return { ...base, name: declared, reason: 'frontmatter 缺少 description' }

  const disableModel = parseInvocationFlag(attrs['disable-model-invocation'])
  const userInvocable = parseInvocationFlag(attrs['user-invocable'])
  if (!disableModel.ok) {
    return {
      ...base,
      name: declared,
      description,
      reason: `disable-model-invocation 的值 "${attrs['disable-model-invocation']}" 不是布尔值`,
    }
  }
  if (!userInvocable.ok) {
    return {
      ...base,
      name: declared,
      description,
      reason: `user-invocable 的值 "${attrs['user-invocable']}" 不是布尔值`,
    }
  }

  const notes = []
  if (dirName && dirName !== declared && kind === 'bundle') {
    notes.push(`目录名 "${dirName}" 与 name "${declared}" 不同，加载时以 name 为准`)
  }

  return {
    ...base,
    name: declared,
    description,
    status: 'ok',
    whenToUse: attrs.whenToUse ?? attrs['when-to-use'] ?? null,
    modelInvocable: disableModel.value === true ? false : true,
    userInvocable: userInvocable.value === false ? false : true,
    notes,
  }
}

/** Scan one root, depth 1 only. Missing or unreadable roots yield an empty list. */
export async function scanRoot(root) {
  let entries
  try {
    entries = await readdir(root.path, { withFileTypes: true })
  } catch {
    return []
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))

  const candidates = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue // `.system`, VCS dirs, dotfiles
    const full = join(root.path, entry.name)
    let info
    try {
      info = await stat(full) // follows symlinks, matching the provider
    } catch {
      continue
    }

    if (info.isDirectory()) {
      const skillPath = join(full, 'SKILL.md')
      if (existsSync(skillPath)) {
        candidates.push(await readCandidate({ root, kind: 'bundle', dirName: entry.name, skillPath }))
        continue
      }
      // A disabled bundle: SKILL.md was renamed to SKILL.md.disabled.
      const disabledPath = join(full, 'SKILL.md.disabled')
      if (existsSync(disabledPath)) {
        candidates.push(
          await readCandidate({ root, kind: 'bundle', dirName: entry.name, skillPath: disabledPath, disabled: true }),
        )
      }
      continue
    }
    if (!info.isFile()) continue
    const lower = entry.name.toLowerCase()
    if (/\.md$/i.test(entry.name) && lower !== 'skill.md') {
      const dirName = basename(entry.name, entry.name.slice(-3))
      candidates.push(await readCandidate({ root, kind: 'flat', dirName, skillPath: full }))
      continue
    }
    // A disabled flat skill: <name>.md.disabled.
    if (/\.md\.disabled$/i.test(entry.name) && lower !== 'skill.md.disabled') {
      const dirName = entry.name.slice(0, -'.md.disabled'.length)
      candidates.push(await readCandidate({ root, kind: 'flat', dirName, skillPath: full, disabled: true }))
    }
  }
  return candidates
}

/**
 * Collect the whole inventory and resolve collisions the way the registry does
 * (lower rank wins, then scan order).
 */
export async function collect(options = {}) {
  const resolved = resolveRoots(options)
  const roots = []
  for (const root of resolved.roots) {
    const skills = root.exists ? await scanRoot(root) : []
    roots.push({
      rank: root.rank,
      source: root.source,
      path: root.path,
      exists: root.exists,
      skills,
    })
  }

  const ordered = roots.flatMap((root) => root.skills)
  const winners = new Map()
  const shadowed = []
  const invalid = []
  const disabled = []

  for (const skill of ordered) {
    // Files renamed to *.disabled never enter the registry, so they neither win
    // nor shadow a name; they are reported separately as 已停用.
    if (skill.disabled) {
      if (skill.status === 'ok') {
        skill.status = 'disabled'
        disabled.push(skill)
      } else {
        invalid.push(skill)
      }
      continue
    }
    if (skill.status !== 'ok') {
      invalid.push(skill)
      continue
    }
    const holder = winners.get(skill.name)
    if (!holder) {
      winners.set(skill.name, skill)
      skill.status = 'active'
      continue
    }
    skill.status = 'shadowed'
    skill.winner = { rank: holder.rank, path: holder.path, source: holder.source }
    shadowed.push(skill)
  }

  const active = [...winners.values()].sort((a, b) => a.name.localeCompare(b.name))
  return {
    cwd: resolved.cwd,
    projectRoot: resolved.projectRoot,
    dshHome: resolved.dshHome,
    agentsHome: resolved.agentsHome,
    roots,
    active,
    shadowed,
    invalid,
    disabled,
    totals: {
      roots: roots.length,
      existingRoots: roots.filter((root) => root.exists).length,
      candidates: ordered.length,
      active: active.length,
      shadowed: shadowed.length,
      invalid: invalid.length,
      disabled: disabled.length,
    },
  }
}

const STATUS_LABEL = {
  active: '✅ 生效',
  shadowed: '⚠️ 被遮蔽',
  invalid: '❌ 无效',
  disabled: '⏸️ 已停用',
}

function clip(text, max) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, Math.max(0, max - 1))}…`
}

function escapeCell(text) {
  return String(text ?? '').replace(/\|/g, '\\|')
}

/** Render the inventory as Markdown for the model-facing tool result. */
export function renderMarkdown(report, { maxDescription = 80 } = {}) {
  const lines = []
  const t = report.totals
  lines.push(
    `# Skill 分布（${t.active} 生效 / ${t.shadowed} 被遮蔽 / ${t.invalid} 无效 / ${t.disabled} 已停用，共 ${t.candidates} 个候选项）`,
  )
  lines.push('')
  lines.push(`- 工作目录：\`${report.cwd}\``)
  lines.push(`- 项目根（最近含 .git 的祖先）：\`${report.projectRoot}\``)
  lines.push(`- 用户根：\`${report.dshHome}\`；共享 agent 根：\`${report.agentsHome}\``)
  lines.push('')

  for (const root of report.roots) {
    const head = root.exists
      ? `## rank ${root.rank} · ${root.source} · \`${root.path}\` — ${root.skills.length} 个`
      : `## rank ${root.rank} · ${root.source} · \`${root.path}\` — 目录不存在`
    lines.push(head)
    if (!root.exists) {
      lines.push('')
      continue
    }
    if (root.skills.length === 0) {
      lines.push('')
      lines.push('_空_')
      lines.push('')
      continue
    }
    lines.push('')
    lines.push('| 技能 | 状态 | 描述 |')
    lines.push('| --- | --- | --- |')
    for (const skill of root.skills) {
      const status =
        skill.status === 'shadowed' ? `⚠️ 被遮蔽（rank ${skill.winner.rank} 胜出）` : STATUS_LABEL[skill.status]
      const name = skill.name ? `\`${skill.name}\`` : `\`${skill.displayName}\`（未命名）`
      lines.push(`| ${name} | ${status} | ${escapeCell(clip(skill.description || skill.reason, maxDescription))} |`)
    }
    lines.push('')
  }

  if (report.shadowed.length > 0) {
    lines.push('## 遮蔽明细')
    lines.push('')
    lines.push('| 被遮蔽技能 | 所在位置 | 胜出者 |')
    lines.push('| --- | --- | --- |')
    for (const skill of report.shadowed) {
      lines.push(
        `| \`${skill.name}\` | rank ${skill.rank} \`${skill.path}\` | rank ${skill.winner.rank} \`${skill.winner.path}\` |`,
      )
    }
    lines.push('')
  }

  if (report.invalid.length > 0) {
    lines.push('## 被丢弃的文件（模型目录里看不到，通常也不会报错）')
    lines.push('')
    lines.push('| 位置 | 原因 |')
    lines.push('| --- | --- |')
    for (const skill of report.invalid) {
      lines.push(`| rank ${skill.rank} \`${skill.path}\` | ${escapeCell(skill.reason)} |`)
    }
    lines.push('')
  }

  lines.push('> 说明：rank 数字越小优先级越高；同名技能只有最低 rank 的那份会进入模型目录。')
  lines.push('> 插件内嵌或运行时注册的 skill（rank 600 / provider=runtime）不在文件系统里，本清单列不出来。')
  return lines.join('\n').trimEnd()
}
