#!/usr/bin/env node
// Standalone cross-platform parity runner for the compiled orca-agent-hook binary.
// Runs with stock Node inside a checkout whose @orca/process-host package is installed and built:
//   node run-windows-native-hook-parity.mjs --bin C:\path\to\orca-agent-hook.exe

import { access } from 'node:fs/promises'
import { resolve } from 'node:path'

import { registerAgentParityCases } from './windows-native-hook-parity-agent-cases.mjs'
import { registerClaudeParityCases } from './windows-native-hook-parity-claude-cases.test-fixtures.mjs'
import { registerExtraParityCases } from './windows-native-hook-parity-extra-cases.mjs'
import { createParityHarness } from './windows-native-hook-parity-harness.test-support.mjs'
import { registerLimitParityCases } from './windows-native-hook-parity-limit-cases.mjs'

function usage() {
  console.error(
    'Usage: node run-windows-native-hook-parity.mjs --bin <path-to-orca-agent-hook[.exe]>'
  )
}

function parseArgs(argv) {
  let binArg
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--help' || argument === '-h') {
      usage()
      process.exit(0)
    }
    if (argument === '--bin') {
      binArg = argv[index + 1]
      index += 1
      continue
    }
    if (argument.startsWith('--bin=')) {
      binArg = argument.slice('--bin='.length)
      continue
    }
    throw new Error(`Unknown argument: ${argument}`)
  }
  if (!binArg) {
    throw new Error('Missing required --bin <path>')
  }
  return resolve(binArg)
}

let binaryPath
try {
  binaryPath = parseArgs(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  usage()
  process.exit(2)
}
const binaryPresent = await access(binaryPath).then(
  () => true,
  () => false
)
if (!binaryPresent) {
  console.error(`orca-agent-hook binary not found: ${binaryPath}`)
  process.exit(2)
}

const harness = createParityHarness(binaryPath)
const tests = []

function test(targetName, label, fn) {
  tests.push({ targetName, label: `${targetName}: ${label}`, fn })
}

registerClaudeParityCases(test, harness)
registerAgentParityCases(test, harness)
registerExtraParityCases(test, harness)
registerLimitParityCases(test, harness, binaryPath)

async function main() {
  await harness.startServer()
  const results = []
  const perTarget = new Map()
  for (const entry of tests) {
    harness.resetCase()
    try {
      await entry.fn()
      results.push({ ...entry, ok: true })
      process.stdout.write(`PASS ${entry.label}\n`)
    } catch (error) {
      const message = error && error.message ? error.message : String(error)
      results.push({ ...entry, ok: false, error: message })
      process.stdout.write(`FAIL ${entry.label}\n${message}\n`)
    }
    const stats = perTarget.get(entry.targetName) ?? { pass: 0, fail: 0 }
    if (results.at(-1).ok) {
      stats.pass += 1
    } else {
      stats.fail += 1
    }
    perTarget.set(entry.targetName, stats)
  }

  process.stdout.write('\nPer-target parity summary:\n')
  for (const [targetName, stats] of perTarget.entries()) {
    const total = stats.pass + stats.fail
    process.stdout.write(
      `  ${stats.fail === 0 ? 'PASS' : 'FAIL'} ${targetName} (${stats.pass}/${total})\n`
    )
  }
  const failed = results.filter((entry) => !entry.ok)
  const passed = results.length - failed.length
  process.stdout.write(
    `\n${passed}/${results.length} checks passed across ${perTarget.size} targets; ${failed.length} failed.\n`
  )
  if (failed.length > 0) {
    process.stdout.write('\nFailures:\n')
    for (const entry of failed) {
      process.stdout.write(`- ${entry.label}\n  ${entry.error}\n`)
    }
    process.exitCode = 1
  }
}

main()
  .catch((error) => {
    console.error(error && error.stack ? error.stack : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await harness.close()
  })
