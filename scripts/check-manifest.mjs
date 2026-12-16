/** One-off manifest gate mirroring dsh-client-modules' compose requirements. */
import fs from 'node:fs'

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const decl = pkg.dsh && pkg.dsh.client
const problems = []

if (!decl) problems.push('missing dsh.client')
if (decl && typeof decl.platform !== 'string') problems.push('platform must be a string')
if (decl && decl.inject !== undefined && !(Array.isArray(decl.inject) && decl.inject.every((x) => typeof x === 'string'))) {
  problems.push('inject must be string[]')
}

const exp = pkg.exports && pkg.exports['./client']
const rel = typeof exp === 'string' ? exp : exp && typeof exp.default === 'string' ? exp.default : undefined
if (!rel) problems.push('exports["./client"] missing')
if (rel && !fs.existsSync(rel)) problems.push(`client bundle missing at ${rel}`)

console.log('platform:', decl && decl.platform)
console.log('inject:', JSON.stringify(decl && decl.inject))
console.log('bundle:', rel, fs.existsSync(rel) ? `(${fs.statSync(rel).size} B)` : 'MISSING')
console.log('version:', pkg.version, '| test script:', pkg.scripts && pkg.scripts.test)
console.log(problems.length ? `PROBLEMS: ${problems.join('; ')}` : 'manifest OK for dsh-client-modules composition')
