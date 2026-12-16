/**
 * dsh-skill-map — SKILL.md editing helpers (Phase 3, v0.4.0).
 *
 * Zero-dependency on purpose (like the rest of this plugin). The frontmatter is
 * rewritten line-by-line: only the managed top-level keys
 * (description, whenToUse / when-to-use, disable-model-invocation, user-invocable)
 * are replaced or removed; every other key (name, metadata, custom keys, their
 * block scalars and continuations) is kept byte-for-byte. `name` is never edited
 * here — renaming a skill is a directory move, not a text edit.
 */
import { randomBytes } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { parseFrontmatter } from './scan.js'

/** Same hard cap as the scanner (scan.js MAX_FILE_BYTES). */
export const MAX_SKILL_BYTES = 512 * 1024
export const MAX_DESCRIPTION_CHARS = 4000
export const MAX_WHEN_CHARS = 4000

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
const KEY_RE = /^([A-Za-z_][\w.-]*)\s*:/

/** YAML double-quoted scalar for the subset the scanner (and the `yaml` package) understand. */
export function quoteYaml(value) {
  const escaped = String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
  return `"${escaped}"`
}

/**
 * Validate and normalize the edit form payload.
 * @param edit - { description, whenToUse, modelInvocable, userInvocable, body }
 * @returns normalized copy; throws TypeError with a user-facing message.
 */
export function normalizeEdit(edit) {
  if (edit === null || typeof edit !== 'object' || Array.isArray(edit)) {
    throw new TypeError('edit 必须是一个对象')
  }
  if (typeof edit.description !== 'string') throw new TypeError('description 必须是文本')
  const description = edit.description.trim()
  if (!description) throw new TypeError('description 不能为空（DSH 要求每个技能都有 description）')
  if (description.length > MAX_DESCRIPTION_CHARS) {
    throw new TypeError(`description 超过 ${MAX_DESCRIPTION_CHARS} 个字符`)
  }
  let whenToUse = edit.whenToUse
  if (whenToUse === undefined) whenToUse = null
  if (whenToUse !== null && typeof whenToUse !== 'string') {
    throw new TypeError('whenToUse 必须是文本或 null')
  }
  const when = whenToUse === null ? '' : whenToUse.trim()
  if (when.length > MAX_WHEN_CHARS) throw new TypeError(`whenToUse 超过 ${MAX_WHEN_CHARS} 个字符`)
  if (typeof edit.modelInvocable !== 'boolean') throw new TypeError('modelInvocable 必须是布尔值')
  if (typeof edit.userInvocable !== 'boolean') throw new TypeError('userInvocable 必须是布尔值')
  if (typeof edit.body !== 'string') throw new TypeError('body 必须是文本')
  return {
    description,
    whenToUse: when || null,
    modelInvocable: edit.modelInvocable,
    userInvocable: edit.userInvocable,
    body: edit.body.replace(/\r\n/g, '\n'),
  }
}

/**
 * Apply one managed-key update to the frontmatter segments.
 * @param segments - [{ key: string|null, lines: string[] }]
 * @param keys - candidate key names (aliases) that belong to this setting
 * @param value - replacement scalar (already YAML-encoded) or null to remove the key
 * @param writeKey - key name used when the setting has to be appended
 */
function applyUpdate(segments, keys, value, writeKey) {
  const has = (segment) => segment.key !== null && keys.includes(segment.key)
  if (value === null) return segments.filter((segment) => !has(segment))
  const line = `${writeKey}: ${value}`
  const index = segments.findIndex(has)
  if (index === -1) return [...segments, { key: writeKey, lines: [line] }]
  const out = []
  let placed = false
  for (const segment of segments) {
    if (!has(segment)) {
      out.push(segment)
      continue
    }
    if (!placed) {
      out.push({ key: writeKey, lines: [line] })
      placed = true
    }
  }
  return out
}

/** Split frontmatter text into top-level key segments (key line + continuation lines). */
function splitSegments(frontmatterText) {
  const segments = []
  for (const line of frontmatterText.split(/\r?\n/)) {
    const match = KEY_RE.exec(line)
    if (match) segments.push({ key: match[1], lines: [line] })
    else if (segments.length > 0) segments[segments.length - 1].lines.push(line)
    else segments.push({ key: null, lines: [line] })
  }
  return segments
}

/**
 * Produce the new SKILL.md text for an edit.
 * @param rawText - current SKILL.md content.
 * @param edit - form payload (see normalizeEdit).
 * @param expectedName - when given, the declared `name` must match it (guards races).
 */
export function buildEditedSkill(rawText, edit, expectedName = null) {
  const normalized = normalizeEdit(edit)
  const source = String(rawText ?? '')
  const parsed = parseFrontmatter(source)
  if (!parsed.ok) throw new TypeError(parsed.reason || 'SKILL.md 的 frontmatter 无法解析，不能通过表单编辑')
  const declaredName = typeof parsed.attrs.name === 'string' ? parsed.attrs.name.trim() : ''
  if (expectedName && declaredName && declaredName !== expectedName) {
    throw new TypeError(`文件里的 name（${declaredName}）与预期（${expectedName}）不一致`)
  }
  const match = FRONTMATTER_RE.exec(source)
  if (!match) throw new TypeError('SKILL.md 缺少合法的 frontmatter 区块（--- ... ---）')

  let segments = splitSegments(match[1])
  segments = applyUpdate(segments, ['description'], quoteYaml(normalized.description), 'description')

  const whenAlias = segments.some((segment) => segment.key === 'when-to-use') ? 'when-to-use' : 'whenToUse'
  segments = applyUpdate(
    segments,
    ['whenToUse', 'when-to-use'],
    normalized.whenToUse ? quoteYaml(normalized.whenToUse) : null,
    whenAlias,
  )
  segments = applyUpdate(
    segments,
    ['disable-model-invocation'],
    normalized.modelInvocable ? null : 'true',
    'disable-model-invocation',
  )
  segments = applyUpdate(segments, ['user-invocable'], normalized.userInvocable ? null : 'false', 'user-invocable')

  const frontmatterText = segments.map((segment) => segment.lines.join('\n')).join('\n')
  const body = normalized.body
  let out = `---\n${frontmatterText}\n---\n`
  if (body) {
    out += body
    if (!body.endsWith('\n')) out += '\n'
  }
  if (Buffer.byteLength(out, 'utf8') > MAX_SKILL_BYTES) {
    throw new TypeError(`SKILL.md 超过上限 ${MAX_SKILL_BYTES} 字节`)
  }
  const check = parseFrontmatter(out)
  if (!check.ok) throw new Error(`写回后的 SKILL.md 无法解析：${check.reason}`)
  if (String(check.attrs.description ?? '').trim() === '') {
    throw new Error('写回后的 description 校验失败')
  }
  return out
}

/**
 * Write text to targetPath through a sibling temp file + rename, so a crash or a
 * full disk never leaves a half-written SKILL.md behind.
 */
export async function writeSkillFileAtomic(targetPath, text) {
  const dir = dirname(targetPath)
  const temp = join(dir, `.${basename(targetPath)}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`)
  await writeFile(temp, text, { encoding: 'utf8', mode: 0o600 })
  try {
    await rename(temp, targetPath)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}
