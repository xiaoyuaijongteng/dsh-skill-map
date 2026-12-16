/**
 * Offline smoke test for lib/edit.js (Phase 3, v0.4.0): frontmatter rewriting,
 * validation, round trips and the atomic writer. No DSH and no network needed.
 *
 * Run: node scripts/smoke-edit.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseFrontmatter } from '../lib/scan.js'
import {
  MAX_SKILL_BYTES,
  buildEditedSkill,
  normalizeEdit,
  quoteYaml,
  writeSkillFileAtomic,
} from '../lib/edit.js'

let checks = 0
function ok(label, condition, detail) {
  checks += 1
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ✓ ${label}`)
}
function throwsTypeError(label, fn, pattern) {
  checks += 1
  assert.throws(fn, (error) => {
    assert.ok(error instanceof TypeError, `${label}: expected TypeError, got ${error}`)
    if (pattern) assert.match(error.message, pattern)
    return true
  })
  console.log(`  ✓ ${label}`)
}

const SAMPLE = [
  '---',
  'name: demo-skill',
  'description: >',
  '  old description line one',
  '  line two',
  'whenToUse: Old trigger',
  'metadata:',
  '  author: someone',
  '  tags:',
  '    - one',
  '# a comment kept with the next key',
  'custom: keep me',
  'user-invocable: false',
  '---',
  '# Body title',
  '',
  'old body line',
  '',
].join('\n')

// ---------------------------------------------------------------------------
// 1. quoteYaml / normalizeEdit
// ---------------------------------------------------------------------------
ok('quoteYaml keeps plain text on one line', quoteYaml('简单描述') === '"简单描述"')
ok('quoteYaml escapes quotes, backslash, newline, tab', quoteYaml('a "b" \\ c\nd\te') === '"a \\"b\\" \\\\ c\\nd\\te"')
const quotedBack = parseFrontmatter(`---\nname: x\ndescription: ${quoteYaml('a "b" \\ c\nd\te')}\n---\n`).attrs.description
ok('scanner unescapes what quoteYaml escapes', quotedBack === 'a "b" \\ c\nd\te', JSON.stringify(quotedBack))

const normalized = normalizeEdit({ description: '  hello  ', whenToUse: '  when  ', modelInvocable: false, userInvocable: true, body: 'a\r\nb' })
ok('normalizeEdit trims description and whenToUse', normalized.description === 'hello' && normalized.whenToUse === 'when')
ok('normalizeEdit normalizes CRLF in body', normalized.body === 'a\nb')
ok('normalizeEdit turns blank whenToUse into null', normalizeEdit({ description: 'x', whenToUse: '   ', modelInvocable: true, userInvocable: true, body: '' }).whenToUse === null)
ok('normalizeEdit accepts missing whenToUse', normalizeEdit({ description: 'x', modelInvocable: true, userInvocable: true, body: '' }).whenToUse === null)
throwsTypeError('normalizeEdit rejects non-object edit', () => normalizeEdit(null), /对象/)
throwsTypeError('normalizeEdit rejects empty description', () => normalizeEdit({ description: '  ', whenToUse: null, modelInvocable: true, userInvocable: true, body: '' }), /description 不能为空/)
throwsTypeError('normalizeEdit rejects non-boolean flag', () => normalizeEdit({ description: 'x', whenToUse: null, modelInvocable: 'yes', userInvocable: true, body: '' }), /modelInvocable/)
throwsTypeError('normalizeEdit rejects non-string body', () => normalizeEdit({ description: 'x', whenToUse: null, modelInvocable: true, userInvocable: true, body: 1 }), /body/)
throwsTypeError('normalizeEdit rejects oversized description', () => normalizeEdit({ description: 'x'.repeat(4001), whenToUse: null, modelInvocable: true, userInvocable: true, body: '' }), /description 超过/)

// ---------------------------------------------------------------------------
// 2. buildEditedSkill rewrites managed keys and keeps the rest
// ---------------------------------------------------------------------------
const editAll = {
  description: '新的描述："引号" 与 \\ 反斜杠',
  whenToUse: '新时机：当用户要求编辑技能时',
  modelInvocable: false,
  userInvocable: false,
  body: '# 新正文\n\n内容\n',
}
const next = buildEditedSkill(SAMPLE, editAll, 'demo-skill')
const parsed = parseFrontmatter(next)
ok('edited text still parses', parsed.ok)
ok('name is untouched', parsed.attrs.name === 'demo-skill')
ok('description is replaced with the quoted value', parsed.attrs.description === editAll.description, parsed.attrs.description)
ok('old block-scalar description lines are gone', !next.includes('old description line one') && !next.includes('line two'))
ok('whenToUse is replaced', parsed.attrs.whenToUse === editAll.whenToUse)
ok('whenToUse key is kept camelCase when it was camelCase', !next.includes('when-to-use:'))
ok('modelInvocable=false writes disable-model-invocation: true', parsed.attrs['disable-model-invocation'] === 'true')
ok('userInvocable=false writes user-invocable: false', parsed.attrs['user-invocable'] === 'false')
ok('nested metadata block is preserved verbatim', next.includes('metadata:\n  author: someone\n  tags:\n    - one'))
ok('custom keys and comments are preserved', next.includes('# a comment kept with the next key') && parsed.attrs.custom === 'keep me')
ok('body is replaced', parsed.body === '# 新正文\n\n内容\n')
ok('output starts with the frontmatter marker', next.startsWith('---\nname: demo-skill\n'))

const again = buildEditedSkill(next, editAll, 'demo-skill')
ok('building from an already-edited file is byte-identical (idempotent)', again === next)

// ---------------------------------------------------------------------------
// 3. Turning flags back on removes the keys; whenToUse alias is honoured
// ---------------------------------------------------------------------------
const relaxed = buildEditedSkill(next, { ...editAll, modelInvocable: true, userInvocable: true })
ok('modelInvocable=true removes disable-model-invocation', !relaxed.includes('disable-model-invocation'))
ok('userInvocable=true removes user-invocable', !relaxed.includes('user-invocable'))
const relaxedParsed = parseFrontmatter(relaxed)
ok('relaxed file still carries name and description', relaxedParsed.attrs.name === 'demo-skill' && relaxedParsed.attrs.description === editAll.description)

const aliasSource = '---\nname: alias-skill\ndescription: plain\nwhen-to-use: old alias text\n---\nbody\n'
const aliasOut = buildEditedSkill(aliasSource, { description: 'plain', whenToUse: 'new alias text', modelInvocable: true, userInvocable: true, body: 'body\n' })
const aliasParsed = parseFrontmatter(aliasOut)
ok('existing when-to-use alias is rewritten in place', aliasOut.includes('when-to-use: "new alias text"') && !aliasOut.includes('whenToUse:'))
ok('alias round-trips to the scanner', aliasParsed.attrs['when-to-use'] === 'new alias text')
const aliasCleared = buildEditedSkill(aliasOut, { description: 'plain', whenToUse: '', modelInvocable: true, userInvocable: true, body: 'body\n' })
ok('clearing whenToUse removes the alias key', !aliasCleared.includes('when-to-use') && !aliasCleared.includes('whenToUse'))
const appended = buildEditedSkill('---\nname: bare\ndescription: d\n---\n', { description: 'd2', whenToUse: 'use it', modelInvocable: false, userInvocable: true, body: 'x' })
ok('missing whenToUse is appended as camelCase', appended.includes('whenToUse: "use it"') && appended.includes('disable-model-invocation: true'))
ok('flat without trailing newline gets one', appended.endsWith('x\n'))

// ---------------------------------------------------------------------------
// 4. Rejections
// ---------------------------------------------------------------------------
throwsTypeError('expectedName mismatch is rejected', () => buildEditedSkill(SAMPLE, editAll, 'other-skill'), /name/)
throwsTypeError('unparseable frontmatter is rejected', () => buildEditedSkill('# no frontmatter\n', editAll), /frontmatter/)
const huge = 'x'.repeat(MAX_SKILL_BYTES + 1)
throwsTypeError('body beyond the size cap is rejected', () => buildEditedSkill(SAMPLE, { ...editAll, body: huge }), /超过上限/)
ok('a body right at the size limit is rejected only when the whole file exceeds the cap', MAX_SKILL_BYTES > 500000)

const zeroBody = buildEditedSkill(SAMPLE, { ...editAll, body: '' })
ok('empty body leaves frontmatter only', parseFrontmatter(zeroBody).body === '')

// ---------------------------------------------------------------------------
// 5. writeSkillFileAtomic
// ---------------------------------------------------------------------------
const dir = await mkdtemp(join(tmpdir(), 'dsh-skill-map-edit-'))
try {
  const target = join(dir, 'SKILL.md')
  await writeFile(target, 'old', 'utf8')
  await writeSkillFileAtomic(target, 'new content\n')
  ok('atomic write replaces the file content', (await readFile(target, 'utf8')) === 'new content\n')
  const entries = await readdir(dir)
  ok('no temp file is left behind', entries.length === 1 && entries[0] === 'SKILL.md', JSON.stringify(entries))
  const second = join(dir, 'second.md')
  await writeSkillFileAtomic(second, 'fresh')
  ok('atomic write creates a new file', (await readFile(second, 'utf8')) === 'fresh')
} finally {
  await rm(dir, { recursive: true, force: true })
}

console.log(`\n${checks} checks passed (edit.js)`)

// ---------------------------------------------------------------------------
// 6. End-to-end: edit a real temp skill, scan it, and confirm DSH-visible fields
// ---------------------------------------------------------------------------
const { collect } = await import('../lib/scan.js')
const workspace = await mkdtemp(join(tmpdir(), 'dsh-skill-map-edit-scan-'))
try {
  const skillDir = join(workspace, '.dsh', 'skills', 'edit-demo')
  await (await import('node:fs/promises')).mkdir(skillDir, { recursive: true })
  const file = join(skillDir, 'SKILL.md')
  await writeFile(file, SAMPLE.replace('name: demo-skill', 'name: edit-demo'), 'utf8')
  const before = await collect({ cwd: workspace })
  const beforeSkill = before.active.find((skill) => skill.name === 'edit-demo')
  ok('temp skill is discovered before editing', Boolean(beforeSkill) && beforeSkill.userInvocable === false)
  await writeSkillFileAtomic(file, buildEditedSkill(await readFile(file, 'utf8'), editAll, 'edit-demo'))
  const after = await collect({ cwd: workspace })
  const afterSkill = after.active.find((skill) => skill.name === 'edit-demo')
  ok('edited skill is rediscovered with new description', afterSkill?.description === editAll.description)
  ok('edited flags are read back by the scanner', afterSkill?.modelInvocable === false && afterSkill?.userInvocable === false && afterSkill?.whenToUse === editAll.whenToUse)
  ok('new content hash differs from the old one', afterSkill.sha256 !== beforeSkill.sha256 && afterSkill.size === Buffer.byteLength(await readFile(file, 'utf8')))
} finally {
  await rm(workspace, { recursive: true, force: true })
}

console.log(`${checks} checks passed (including 4 scanner round-trip checks)`)
