#!/usr/bin/env node
/**
 * Terminal runner for the same scanner the `skill_map` tool uses.
 *
 *   dsh-skill-map                     # current directory
 *   dsh-skill-map --cwd D:\repo       # resolve roots for another workspace
 *   dsh-skill-map --json              # machine-readable report
 *   dsh-skill-map --custom D:\skills  # extra rank-300 roots (repeatable)
 *   dsh-skill-map --max-desc 120      # longer descriptions in the table
 */
import { collect, renderMarkdown } from '../lib/scan.js'

const argv = process.argv.slice(2)
const options = { cwd: undefined, customDirs: [], json: false, maxDescription: 80 }
let invalid = null

for (let index = 0; index < argv.length; index += 1) {
  const arg = argv[index]
  const next = () => {
    const value = argv[index + 1]
    if (value === undefined) throw new Error(`${arg} 需要一个值`)
    index += 1
    return value
  }
  try {
    if (arg === '--json') options.json = true
    else if (arg === '--cwd' || arg === '-C') options.cwd = next()
    else if (arg === '--custom' || arg === '--custom-dir') options.customDirs.push(next())
    else if (arg === '--max-desc') options.maxDescription = Number.parseInt(next(), 10) || 80
    else if (arg === '--help' || arg === '-h') {
      console.log('用法：dsh-skill-map [--cwd <dir>] [--custom <dir>]... [--json] [--max-desc <n>]')
      process.exit(0)
    } else invalid = arg
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }
  if (invalid) break
}

if (invalid) {
  console.error(`未知参数：${invalid}（--help 查看用法）`)
  process.exit(2)
}

const report = await collect({ cwd: options.cwd, customDirs: options.customDirs })

if (options.json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(renderMarkdown(report, { maxDescription: options.maxDescription }))
}

// A non-empty inventory is success even when some files are invalid: those are
// reported inside the table, not as a process failure.
process.exitCode = 0
