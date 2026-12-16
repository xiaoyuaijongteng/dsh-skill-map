/**
 * Self-check for dsh-skill-map: builds a throwaway workspace covering every
 * discovery rule, then exercises both the scanner and the tool definition.
 *
 *   node scripts/smoke.mjs
 */
import { mkdtemp, mkdir, rm, writeFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

import { collect, renderMarkdown, findProjectRoot } from '../lib/scan.js'
import { apply, name, inject } from '../lib/index.js'

const root = await mkdtemp(join(tmpdir(), 'skill-map-'))
const failures = []

function check(label, fn) {
  try {
    fn()
    console.log(`  ok   ${label}`)
  } catch (error) {
    failures.push(label)
    console.log(`  FAIL ${label}\n       ${error.message.split('\n')[0]}`)
  }
}

async function skill(relativeDir, fileName, body) {
  const dir = join(root, relativeDir)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, fileName), body, 'utf8')
}

try {
  // Keep the two home roots inside the sandbox so the run is hermetic.
  process.env.DSH_HOME = join(root, 'home-dsh')
  process.env.DSH_AGENTS_HOME = join(root, 'home-agents')
  process.env.DSH_SKILL_MAP_DATA_DIR = join(root, 'plugin-data-test')

  // A `.git` marker turns this directory into a project root, exactly like the provider.
  await mkdir(join(root, '.git'), { recursive: true })
  await mkdir(join(root, 'nested', 'deeper'), { recursive: true })

  await skill('.dsh/skills/alpha', 'SKILL.md', '---\nname: alpha\ndescription: Alpha skill\n---\n\nBody.\n')
  await skill(
    '.dsh/skills/block-scalar',
    'SKILL.md',
    '---\nname: block-scalar\ndescription: |\n  Line one.\n  Line two.\nuser-invocable: off\n---\n',
  )
  await skill('.dsh/skills/Bad_Name', 'SKILL.md', '---\nname: Bad_Name\ndescription: bad name\n---\n')
  await skill('.dsh/skills/no-desc', 'SKILL.md', '---\nname: no-desc\n---\n')
  await skill('.dsh/skills/bad-bool', 'SKILL.md', '---\nname: bad-bool\ndescription: x\ndisable-model-invocation: maybe\n---\n')
  // A disabled bundle: SKILL.md renamed to SKILL.md.disabled (not loaded by the registry).
  await skill('.dsh/skills/off-skill', 'SKILL.md.disabled', '---\nname: off-skill\ndescription: Disabled skill\n---\n')
  // A disabled file that is also invalid is still reported as invalid.
  await skill('.dsh/skills/bad-disabled', 'SKILL.md.disabled', 'no frontmatter here\n')
  await skill('.dsh/skills/.hidden', 'SKILL.md', '---\nname: hidden\ndescription: should be skipped\n---\n')
  await skill('.dsh/skills', 'plain-file.md', 'no frontmatter at all\n')
  await mkdir(join(root, '.dsh/skills/no-manifest'), { recursive: true })
  await writeFile(join(root, '.dsh/skills/no-manifest/README.md'), 'not a skill\n', 'utf8')
  await skill('.agents/skills/alpha', 'SKILL.md', '---\nname: alpha\ndescription: Project-level alpha wins\n---\n')
  await skill('.agents/skills', 'flat-one.md', '---\nname: flat-one\ndescription: Flat file skill\n---\n')

  // A linked bundle directory must still be recognised (stat follows symlinks).
  let linked = true
  try {
    await symlink(join(root, '.dsh/skills/alpha'), join(root, '.agents/skills/linked-alpha'), 'junction')
  } catch {
    linked = false
  }

  const report = await collect({ cwd: join(root, 'nested', 'deeper') })

  console.log('\nscanner:')
  check('project root is the nearest .git ancestor', () => assert.equal(report.projectRoot, root))
  check('findProjectRoot agrees', () => assert.equal(findProjectRoot(join(root, 'nested', 'deeper')), root))

  const byRank = (rank) => report.roots.find((entry) => entry.rank === rank)
  check('rank 100 root exists', () => assert.equal(byRank(100).exists, true))
  check('rank 400/500 roots are absent here', () => {
    assert.equal(byRank(400).exists, false)
    assert.equal(byRank(500).exists, false)
  })
  check('rank 100 found exactly the two valid bundles', () => {
    const ok = byRank(100)
      .skills.filter((skill) => skill.status !== 'invalid' && skill.status !== 'disabled')
      .map((skill) => skill.name)
    assert.deepEqual(ok.sort(), ['alpha', 'block-scalar'])
  })
  check('rank 200 found the duplicate and the flat file', () => {
    const names = byRank(200).skills.filter((skill) => skill.status !== 'invalid').map((skill) => skill.name)
    assert.deepEqual([...new Set(names)].sort(), ['alpha', 'flat-one'])
  })
  check('lower rank wins the collision, higher rank is shadowed', () => {
    assert.deepEqual(report.active.map((skill) => skill.name), ['alpha', 'block-scalar', 'flat-one'])
    assert.ok(report.shadowed.length >= 1)
    assert.ok(report.shadowed.every((skill) => skill.rank === 200 && skill.winner.rank === 100))
  })
  check('every invalid file is reported with a reason', () => {
    const reasons = report.invalid.map((skill) => `${skill.displayName}: ${skill.reason}`)
    assert.equal(report.invalid.length, 5, reasons.join(' | '))
    assert.ok(report.invalid.some((skill) => /kebab-case/.test(skill.reason)))
    assert.ok(report.invalid.some((skill) => /缺少 description/.test(skill.reason)))
    assert.ok(report.invalid.some((skill) => /disable-model-invocation/.test(skill.reason)))
    assert.ok(report.invalid.some((skill) => /frontmatter/.test(skill.reason)))
    assert.ok(report.invalid.some((skill) => skill.displayName === 'bad-disabled'))
  })
  check('renamed SKILL.md.disabled is reported as disabled, not active or invalid', () => {
    assert.equal(report.disabled.length, 1, report.disabled.map((skill) => skill.displayName).join(','))
    const off = report.disabled[0]
    assert.equal(off.name, 'off-skill')
    assert.equal(off.status, 'disabled')
    assert.equal(off.disabled, true)
    assert.ok(off.path.endsWith('SKILL.md.disabled'))
    assert.ok(!report.active.some((skill) => skill.name === 'off-skill'))
    assert.equal(report.totals.disabled, 1)
    assert.equal(report.totals.active + report.totals.shadowed + report.totals.invalid + report.totals.disabled, report.totals.candidates)
  })
  check('dot-directories and bundles without SKILL.md are skipped', () => {
    const all = report.roots.flatMap((entry) => entry.skills)
    assert.ok(!all.some((skill) => skill.name === 'hidden'))
    assert.ok(!all.some((skill) => skill.path.includes('no-manifest')))
  })
  check('block scalar descriptions are joined', () => {
    const found = report.active.find((skill) => skill.name === 'block-scalar')
    assert.equal(found.description, 'Line one.\nLine two.')
    assert.equal(found.userInvocable, false)
  })
  check('flat skill keeps its own file path', () => {
    const found = report.active.find((skill) => skill.name === 'flat-one')
    assert.ok(found.path.endsWith('flat-one.md'))
    assert.equal(found.kind, 'flat')
  })
  if (linked) {
    check('symlinked bundle directory is scanned', () => {
      const found = report.roots.flatMap((entry) => entry.skills).find((skill) => skill.displayName === 'linked-alpha')
      assert.ok(found, 'linked-alpha was not scanned')
      assert.equal(found.status, 'shadowed')
    })
  } else {
    console.log('  skip symlinked bundle directory (needs privilege on this host)')
  }
  check('markdown render mentions the shadowed duplicate', () => {
    const text = renderMarkdown(report)
    assert.ok(text.includes('遮蔽明细'))
    assert.ok(text.includes('被遮蔽'))
    assert.ok(text.includes('已停用'))
  })

  console.log('\ntool definition:')
  const seen = {}
  // `inject` is deliberately a no-op here: this harness has no Web server, so the
  // plugin must still register its tool when the webServer service never appears.
  const fakeCtx = {
    tools: { register: (definition) => ((seen.definition = definition), () => {}) },
    inject: () => {},
  }
  apply(fakeCtx)
  const definition = seen.definition
  check('plugin metadata', () => {
    assert.equal(name, 'skill-map')
    assert.deepEqual(inject, ['tools'])
  })
  check('tool registers under the expected name', () => {
    assert.equal(definition.name, 'skill_map')
    assert.ok(definition.description.length > 40)
  })
  check('parameters schema is a closed-enough object schema', () => {
    assert.equal(definition.parameters.type, 'object')
    assert.deepEqual(Object.keys(definition.parameters.properties), ['cwd', 'customDirs', 'format'])
    assert.deepEqual(definition.parameters.properties.format.enum, ['markdown', 'json'])
  })
  check('output schema requires text', () => {
    assert.deepEqual(definition.output.schema.required, ['text'])
    assert.equal(definition.output.schema.additionalProperties, false)
  })
  check('output schema is satisfiable by a plain text payload', () => {
    assert.equal(typeof definition.execute, 'function')
  })
  check('render turns the value into text blocks', () => {
    const blocks = definition.output.render({}, { text: 'hello' })
    assert.deepEqual(blocks, [{ type: 'text', text: 'hello' }])
  })

  const markdown = await definition.execute({ cwd: root })
  check('execute returns a non-empty markdown report', () => {
    assert.equal(typeof markdown.text, 'string')
    assert.ok(markdown.text.includes('Skill 分布'))
    assert.ok(markdown.text.includes('`alpha`'))
  })
  const json = await definition.execute({ cwd: root, format: 'json' })
  check('execute honours format=json', () => {
    const parsed = JSON.parse(json.text)
    assert.equal(parsed.totals.active, 3)
    assert.equal(parsed.roots.length, 4)
  })

  const extra = join(root, 'custom-root')
  await mkdir(join(extra, 'custom-skill'), { recursive: true })
  await writeFile(
    join(extra, 'custom-skill', 'SKILL.md'),
    '---\nname: custom-skill\ndescription: from customDir\n---\n',
    'utf8',
  )
  const withCustom = await collect({ cwd: root, customDirs: [extra] })
  check('customDirs are honoured as rank 300', () => {
    const found = withCustom.active.find((skill) => skill.name === 'custom-skill')
    assert.ok(found, 'custom-skill missing')
    assert.equal(found.rank, 300)
    assert.equal(withCustom.roots.filter((entry) => entry.rank === 300).length, 1)
  })
} finally {
  await rm(root, { recursive: true, force: true })
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed: ${failures.join(', ')}`)
  process.exitCode = 1
} else {
  console.log('\nall checks passed')
}
