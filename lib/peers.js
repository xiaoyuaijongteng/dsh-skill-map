/**
 * Same-machine companion detection.
 *
 * Several community plugins manage DSH skills too. We do not try to disable
 * them; we only tell the user what we found in the active profile and how the
 * two interact. Everything here is read-only and best-effort: a missing or
 * unreadable profile simply yields an empty list.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'

const norm = (p) => String(p).replace(/\\/g, '/')

function hasFile(dir, ...parts) {
  return Boolean(dir) && existsSync(join(dir, ...parts))
}

/**
 * Known companion plugins. `match(dir)` is only consulted for packages whose
 * npm name is shared by two different projects (`dsh-skill-manager`).
 */
export const KNOWN_PEERS = [
  {
    id: 'skill-manager-gui',
    packageName: 'dsh-plugin-skill-manager-gui',
    owner: 'luoying2334',
    kind: 'conflict',
    title: '技能管理器 dsh-plugin-skill-manager-gui',
    detail:
      '它也会在设置页直接新建、编辑、删除 SKILL.md 文件，和 dsh-skill-map 的「编辑 / 回滚」会改到同一批文件。',
    advice: '建议只保留一个编辑入口；两个都留着时，保存前先在本面板刷新一次，避免拿旧内容互相覆盖。',
  },
  {
    id: 'skill-manager-sulfide2085',
    packageName: 'dsh-skill-manager',
    owner: 'sulfide2085',
    match: (dir) => hasFile(dir, 'lib', 'skill-repo.js') || hasFile(dir, 'lib', 'skill-zip.js'),
    kind: 'compatible',
    title: '技能管理器 dsh-skill-manager（sulfide2085）',
    detail:
      '它通过把 SKILL.md 改名为 SKILL.md.disabled 来停用技能；本插件已把 .disabled 识别为「已停用」，编辑时也会改到那个文件。',
    advice: '可以一起用：停用的技能在列表里显示为「已停用」，展开即可看到。',
  },
  {
    id: 'skill-manager-clapeill',
    packageName: 'dsh-skill-manager',
    owner: 'CLAPEILL',
    match: (dir) => hasFile(dir, 'lib', 'provider.js') || hasFile(dir, 'lib', 'core.js'),
    kind: 'info',
    title: '技能管理器 dsh-skill-manager（CLAPEILL）',
    detail:
      '它用一个隐藏的 provider 决定模型能看到哪些技能、每个工作区默认启用哪些技能，不修改磁盘上的 SKILL.md。',
    advice: '本面板列出的是磁盘上的全部技能；某个技能在对话里看不到时，请对照它的「隐藏 / 默认技能集」设置。',
  },
  {
    id: 'skills-manager-wisdoverse',
    packageName: '@wisdoverse/dsh-skills-manager',
    owner: 'Wisdoverse',
    kind: 'info',
    title: '技能管理器 @wisdoverse/dsh-skills-manager',
    detail:
      '它给技能附加自己的 triggers / hooks 覆盖，并保存在它自己的 JSON 里，不改 SKILL.md 原文。',
    advice: '本面板看到的是原文；同一技能的两套触发规则请以它的配置为准。',
  },
]

function profileDirs({ dshHome } = {}) {
  const env = process.env
  const home = resolve(dshHome ?? env.DSH_HOME ?? join(homedir(), '.dsh'))
  const dirs = []
  const push = (dir) => {
    const abs = resolve(dir)
    if (!dirs.some((d) => d === abs) && hasFile(abs, 'package.json')) dirs.push(abs)
  }
  if (env.DSH_PROFILE_DIR) push(env.DSH_PROFILE_DIR)
  const profiles = join(home, 'profiles')
  if (env.DSH_PROFILE) push(join(profiles, env.DSH_PROFILE))
  else if (existsSync(profiles)) {
    try {
      for (const name of readdirSync(profiles).sort()) push(join(profiles, name))
    } catch {
      /* unreadable profiles directory: report nothing */
    }
  }
  if (dirs.length === 0) push(join(profiles, 'web'))
  return { dshHome: home, dirs }
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function installedPackage(profileDir, packageName) {
  const dir = join(profileDir, 'node_modules', ...packageName.split('/'))
  const meta = readJson(join(dir, 'package.json'))
  return { dir: existsSync(dir) ? dir : null, version: typeof meta?.version === 'string' ? meta.version : null }
}

function candidatesFor(profileDir, packageName) {
  const base = KNOWN_PEERS.find((c) => c.packageName === packageName)
  if (!base) return []
  const shared = KNOWN_PEERS.filter((c) => c.packageName === packageName)
  if (shared.length === 1) return [{ candidate: base, resolved: true }]
  const installed = installedPackage(profileDir, packageName)
  if (installed.dir) {
    for (const candidate of shared) {
      if (typeof candidate.match === 'function' && candidate.match(installed.dir)) return [{ candidate, resolved: true }]
    }
  }
  // Same npm name, installed files do not tell the two projects apart.
  return [{ candidate: null, resolved: false }]
}

/**
 * Inspect the DSH profile(s) for known companion skill-manager plugins.
 *
 * @param {{ dshHome?: string }} [options]
 * @returns {{ dshHome: string, profiles: Array<{ name: string, dir: string }>, peers: Array<object> }}
 */
export function detectPeers({ dshHome } = {}) {
  const { dshHome: home, dirs } = profileDirs({ dshHome })
  const profiles = dirs.map((dir) => ({ name: basename(dir), dir }))
  const seen = new Map()
  for (const profile of profiles) {
    const pkg = readJson(join(profile.dir, 'package.json'))
    if (!pkg) continue
    const bundles = Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : []
    const names = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {}),
      ...bundles.filter((x) => typeof x === 'string'),
    ])
    for (const packageName of names) {
      const hit = KNOWN_PEERS.find((c) => c.packageName === packageName)
      if (!hit) continue
      const installed = installedPackage(profile.dir, packageName)
      for (const { candidate, resolved } of candidatesFor(profile.dir, packageName)) {
        const meta = candidate ?? {
          id: 'skill-manager-unknown',
          packageName,
          owner: 'sulfide2085 或 CLAPEILL',
          kind: 'info',
          title: '技能管理器 dsh-skill-manager',
          detail: 'npm 上同名有两个项目（sulfide2085 与 CLAPEILL），从已安装的文件看不出是哪一个。',
          advice: '据其 README 判断它是否改磁盘文件：改名停用/直接编辑会与本面板共享文件，仅隐藏 provider 则不会。',
        }
        if (seen.has(meta.id)) continue
        seen.set(meta.id, {
          id: meta.id,
          packageName: meta.packageName,
          owner: meta.owner,
          kind: meta.kind,
          title: meta.title,
          detail: meta.detail,
          advice: meta.advice,
          version: installed.version,
          profile: profile.name,
          ambiguous: !resolved,
          sources: { dependency: Boolean(pkg.dependencies?.[packageName] || pkg.optionalDependencies?.[packageName]), bundle: bundles.includes(packageName) },
        })
      }
    }
  }
  return { dshHome: home, profiles, peers: [...seen.values()] }
}

/** Compact form stored in the catalog payload. */
export function peersPayload({ dshHome } = {}) {
  const report = detectPeers({ dshHome })
  return {
    profiles: report.profiles.map((p) => ({ name: p.name, dir: norm(p.dir) })),
    peers: report.peers.map((p) => ({
      id: p.id,
      packageName: p.packageName,
      owner: p.owner,
      kind: p.kind,
      title: p.title,
      detail: p.detail,
      advice: p.advice,
      version: p.version,
      profile: p.profile,
      ambiguous: p.ambiguous,
    })),
  }
}
