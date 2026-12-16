/**
 * Offline smoke test for the v0.3.0 data layer: rule tags, cache merge rules,
 * backup rotation and settings. Everything is written under a temp directory.
 *
 * Run: node scripts/smoke-store.mjs
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { collect } from '../lib/scan.js'
import {
  BACKUP_KEEP,
  MAX_SUMMARY_CHARS,
  backupDirectory,
  clearSummary,
  createBackup,
  freshCache,
  listBackups,
  loadCache,
  loadSettings,
  mergeEntry,
  readBackup,
  resolveDataDir,
  saveSummaryText,
  saveSettings,
  setManualTags,
  sha256Hex,
  skillKey,
  syncCache,
  validateManualTags,
} from '../lib/store.js'
import { TAG_CATEGORIES, inferTags } from '../lib/tags.js'

let checks = 0
function ok(label, condition, detail) {
  checks += 1
  assert.ok(condition, `${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ✓ ${label}`)
}

const root = await mkdtemp(join(tmpdir(), 'dsh-skill-map-store-'))
const dataDir = join(root, 'data')
const workspace = join(root, 'ws')
process.env.DSH_SKILL_MAP_DATA_DIR = dataDir
process.env.DSH_HOME = join(root, 'dsh-home')
process.env.DSH_AGENTS_HOME = join(root, 'agents-home')

try {
  // ---------------------------------------------------------------------
  // 1. Rule tags
  // ---------------------------------------------------------------------
  ok('ten fixed tag categories', TAG_CATEGORIES.length === 10 && TAG_CATEGORIES[9] === '其他')
  ok('unknown skill falls back to 其他', JSON.stringify(inferTags({ name: 'mystery', description: 'does something' })) === '["其他"]')
  const docxTags = inferTags({ name: 'docx', description: 'Create, read, edit Word documents .docx with formatting' })
  ok('Word document skill is tagged 文档处理', docxTags.includes('文档处理'), JSON.stringify(docxTags))
  const frontTags = inferTags({ name: 'frontend-design', description: 'Guidance for visual design, typography and UI aesthetics' })
  ok('UI/visual skill is tagged 前端设计', frontTags.includes('前端设计'), JSON.stringify(frontTags))
  const secTags = inferTags({ name: 'security-scan', description: 'security audit and vulnerability scanning for secrets' })
  ok('security skill is tagged 安全审计', secTags.includes('安全审计'), JSON.stringify(secTags))
  ok('every inferred tag is in the fixed enum', [...docxTags, ...frontTags, ...secTags].every((tag) => TAG_CATEGORIES.includes(tag)))
  const weighted = inferTags({ name: 'docx', displayName: 'x', description: 'css' })
  ok('name keyword dominates the body keyword', weighted.includes('文档处理') && !weighted.includes('前端设计'), JSON.stringify(weighted))

  // ---------------------------------------------------------------------
  // 2. Cache merge rules
  // ---------------------------------------------------------------------
  const fakeSkill = (sha) => ({
    name: 'alpha',
    displayName: 'alpha',
    path: join(workspace, '.dsh', 'skills', 'alpha', 'SKILL.md'),
    rank: 100,
    status: 'active',
    description: 'web ui css react design',
    sha256: sha,
    mtimeMs: 1,
    size: 10,
  })
  const first = mergeEntry(null, fakeSkill('aaa'), { writability: 'writable', now: '2026-01-01T00:00:00.000Z' })
  ok('new entry records firstSeenAt = lastSeenAt', first.firstSeenAt === '2026-01-01T00:00:00.000Z' && first.tags.manual.length === 0)
  ok('writability is persisted', first.writability === 'writable')
  first.tags.manual = ['工具集成']
  first.summary = { text: 'condensed', sourceHash: 'aaa', model: 'm', updatedAt: '2026-01-02T00:00:00.000Z', state: 'ready' }
  const same = mergeEntry(first, fakeSkill('aaa'), { now: '2026-01-03T00:00:00.000Z' })
  ok('manual tags survive an unchanged content hash', JSON.stringify(same.tags.manual) === '["工具集成"]')
  ok('firstSeenAt is preserved while lastSeenAt moves', same.firstSeenAt === first.firstSeenAt && same.lastSeenAt === '2026-01-03T00:00:00.000Z')
  ok('summary stays ready while sourceHash matches', same.summary.state === 'ready')
  const changed = mergeEntry(same, fakeSkill('bbb'), { now: '2026-01-04T00:00:00.000Z' })
  ok('manual tags are cleared when content changes', changed.tags.manual.length === 0)
  ok('summary turns stale when content changes', changed.summary.state === 'stale', String(changed.summary.state))
  ok('key is path::name', skillKey(fakeSkill('bbb')).endsWith('::alpha') && skillKey(fakeSkill('bbb')).includes('/.dsh/skills/alpha/SKILL.md'))

  // ---------------------------------------------------------------------
  // 3. resolveDataDir precedence
  // ---------------------------------------------------------------------
  ok('env override wins', resolveDataDir() === resolve(dataDir))
  const saved = process.env.DSH_SKILL_MAP_DATA_DIR
  delete process.env.DSH_SKILL_MAP_DATA_DIR
  ok('DSH_HOME gets plugin-data/dsh-skill-map', resolveDataDir() === join(resolve(process.env.DSH_HOME), 'plugin-data', 'dsh-skill-map'))
  ok('explicit dshHome beats env', resolveDataDir({ dshHome: join(root, 'other') }) === join(resolve(root, 'other'), 'plugin-data', 'dsh-skill-map'))
  const explicit = join(root, 'explicit-data')
  ok('explicit dataDir is used verbatim', resolveDataDir({ dataDir: explicit }) === resolve(explicit))
  process.env.DSH_SKILL_MAP_DATA_DIR = saved

  // ---------------------------------------------------------------------
  // 4. syncCache against a real scan report
  // ---------------------------------------------------------------------
  const skillDir = join(workspace, '.dsh', 'skills', 'alpha')
  await mkdir(skillDir, { recursive: true })
  const skillText = '---\nname: alpha\ndescription: Build web ui components with react and css\n---\n# Alpha\n'
  await writeFile(join(skillDir, 'SKILL.md'), skillText, 'utf8')
  const report = await collect({ cwd: workspace, dshHome: process.env.DSH_HOME, agentsHome: process.env.DSH_AGENTS_HOME })
  ok('fixture skill is active', report.active.length === 1 && report.active[0].name === 'alpha')
  ok('scanner attaches sha256 to each candidate', report.active[0].sha256 === sha256Hex(Buffer.from(skillText, 'utf8')))
  const cache = await syncCache({ report })
  const onDisk = JSON.parse(await readFile(join(dataDir, 'cache.json'), 'utf8'))
  ok('cache.json was written with schema version 1', onDisk.version === 1)
  const key = skillKey(report.active[0])
  const saved2 = onDisk.entries[key]
  ok('entry stores tags, summary placeholder and writability', Array.isArray(saved2.tags.auto) && saved2.summary === null && saved2.writability === 'writable', JSON.stringify(saved2.writability))
  const loaded = await loadCache()
  ok('loadCache round-trips the entry', Boolean(loaded.entries[key]))
  const corruptDir = join(root, 'corrupt-data')
  await mkdir(corruptDir, { recursive: true })
  await writeFile(join(corruptDir, 'cache.json'), '{not json', 'utf8')
  const recovered = await loadCache({ dataDir: corruptDir })
  ok('a corrupt cache file is treated as empty', Object.keys(recovered.entries).length === 0)
  ok('an empty cache is produced fresh', Object.keys(freshCache().entries).length === 0)

  // ---------------------------------------------------------------------
  // 4b. Phase 2 store writes: manual tags and summary text.
  // ---------------------------------------------------------------------
  assert.throws(() => validateManualTags('x'), /must be an array/)
  assert.throws(() => validateManualTags(['不存在的标签']), /unknown tag/)
  ok(
    'validateManualTags keeps order and drops duplicates',
    JSON.stringify(validateManualTags(['安全审计', '编码协作', '安全审计'])) === '["安全审计","编码协作"]',
  )
  const tagged = await setManualTags(key, ['安全审计', '安全审计', '编码协作'])
  ok(
    'setManualTags persists manual tags and keeps auto tags',
    JSON.stringify(tagged.manual) === '["安全审计","编码协作"]' && tagged.auto.length > 0,
  )
  ok(
    'manual tags are visible from a fresh load',
    JSON.stringify((await loadCache()).entries[key].tags.manual) === '["安全审计","编码协作"]',
  )
  await assert.rejects(() => setManualTags('missing::x', []), (error) => error.code === 'SKILL_NOT_FOUND')
  const summary = await saveSummaryText(key, ' 一句话用途：测试\n- 要点一 ')
  ok(
    'saveSummaryText trims and anchors to the content hash',
    summary.text === '一句话用途：测试\n- 要点一' &&
      summary.sourceHash === report.active[0].sha256 &&
      summary.state === 'ready',
    JSON.stringify(summary),
  )
  await assert.rejects(() => saveSummaryText(key, '   '), /must not be empty/)
  await assert.rejects(() => saveSummaryText(key, 'x'.repeat(MAX_SUMMARY_CHARS + 1)), /exceeds/)
  const again = await syncCache({ report })
  ok(
    'syncCache preserves manual tags and ready summary while content is unchanged',
    JSON.stringify(again.entries[key].tags.manual) === '["安全审计","编码协作"]' &&
      again.entries[key].summary?.state === 'ready',
  )
  await writeFile(join(skillDir, 'SKILL.md'), `${skillText}\nmore content\n`, 'utf8')
  const report2 = await collect({ cwd: workspace, dshHome: process.env.DSH_HOME, agentsHome: process.env.DSH_AGENTS_HOME })
  const cache2 = await syncCache({ report: report2 })
  ok('manual tags are cleared when the skill content changes', cache2.entries[key].tags.manual.length === 0)
  ok('summary turns stale when the skill content changes', cache2.entries[key].summary?.state === 'stale')
  await setManualTags(key, ['工具集成'])
  await clearSummary(key)
  const afterClear = await loadCache()
  ok(
    'clearSummary removes only the summary',
    afterClear.entries[key].summary === null && JSON.stringify(afterClear.entries[key].tags.manual) === '["工具集成"]',
  )

  // ---------------------------------------------------------------------
  // 5. Backups
  // ---------------------------------------------------------------------
  const bkey = 'C:/x/SKILL.md::alpha'
  const t0 = new Date('2026-02-01T10:00:00.000Z')
  const b1 = await createBackup({ dataDir, key: bkey, content: 'v1', now: t0 })
  const b2 = await createBackup({ dataDir, key: bkey, content: 'v2', now: t0 })
  ok('same-timestamp backups get distinct names', b1.file !== b2.file && b2.file.endsWith('-edit-2.md'), b2.file)
  ok('backup records sha256 and size', b1.sha256 === sha256Hex('v1') && b1.size === 2)
  const listed = await listBackups({ dataDir, key: bkey })
  ok('listBackups returns both newest first', listed.length === 2 && listed[0].file === b2.file)
  ok('readBackup returns the stored snapshot', (await readBackup({ dataDir, key: bkey, file: b1.file })) === 'v1')
  await assert.rejects(() => readBackup({ dataDir, key: bkey, file: '../evil.md' }), /invalid backup file name/)
  await assert.rejects(() => readBackup({ dataDir, key: bkey, file: 'not-listed.md' }), /not found/)
  await assert.rejects(() => createBackup({ dataDir, content: 'x' }), /requires a skill key/)
  await assert.rejects(() => createBackup({ dataDir, key: bkey }), /requires the current file content/)
  ok('backup directory name is short and stable', backupDirectory({ dataDir, key: bkey }) === backupDirectory({ dataDir, key: bkey }))

  const manyDir = join(root, 'many-data')
  for (let i = 0; i < BACKUP_KEEP + 3; i += 1) {
    await createBackup({ dataDir: manyDir, key: bkey, content: `v${i}`, now: new Date(Date.UTC(2026, 2, 1, 0, 0, i)) })
  }
  const many = await listBackups({ dataDir: manyDir, key: bkey })
  ok('rotation keeps exactly BACKUP_KEEP snapshots', many.length === BACKUP_KEEP, String(many.length))
  ok('rotation keeps the newest and evicts the oldest', many[0].sha256 === sha256Hex(`v${BACKUP_KEEP + 2}`) && !many.some((item) => item.sha256 === sha256Hex('v0')))

  // ---------------------------------------------------------------------
  // 6. Settings
  // ---------------------------------------------------------------------
  ok('default settings select user-dsh', (await loadSettings()).defaultTarget === 'user-dsh')
  await saveSettings({ defaultTarget: 'project-dsh' })
  ok('settings round-trip', (await loadSettings()).defaultTarget === 'project-dsh')
  await writeFile(join(dataDir, 'settings.json'), '[]', 'utf8')
  ok('corrupt settings fall back to defaults', (await loadSettings()).defaultTarget === 'user-dsh')

  console.log(`\n${checks} checks passed (${dataDir}).`)
} finally {
  await rm(root, { recursive: true, force: true })
}
