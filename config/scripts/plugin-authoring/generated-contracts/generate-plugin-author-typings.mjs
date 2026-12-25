// Generate the host API typings `orca plugin types` copies into plugins, from the host-API table.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { runProcessSync } from '@orca/process-host'
import { resolveOxcCliInvocation } from '../../tool-invocation/oxc-cli-invocation.mjs'
import { loadPluginSchemaModule, REPO_ROOT } from './plugin-schema-module-loader.mjs'

const {
  PLUGIN_HOST_TYPINGS_FILE,
  PLUGIN_HOST_WORKSPACE_FILES_TYPINGS_FILE,
  renderPluginHostTypings,
  renderPluginHostWorkspaceFilesTypings
} = loadPluginSchemaModule('authoring/plugin-host-typings.ts')
const check = process.argv.includes('--check')
const { command, prefixArgs } = resolveOxcCliInvocation('oxfmt', 'oxfmt', REPO_ROOT)
const formattedWorkspaceFiles = runProcessSync({
  program: command,
  args: [
    ...prefixArgs,
    '--threads=1',
    `--stdin-filepath=${PLUGIN_HOST_WORKSPACE_FILES_TYPINGS_FILE}`
  ],
  cwd: REPO_ROOT,
  input: renderPluginHostWorkspaceFilesTypings()
})
if (formattedWorkspaceFiles.code !== 0) {
  throw new Error(
    `Could not format ${PLUGIN_HOST_WORKSPACE_FILES_TYPINGS_FILE}: ${formattedWorkspaceFiles.stderr}`
  )
}
for (const [file, text] of [
  [PLUGIN_HOST_TYPINGS_FILE, renderPluginHostTypings()],
  [PLUGIN_HOST_WORKSPACE_FILES_TYPINGS_FILE, formattedWorkspaceFiles.stdout]
]) {
  const target = path.join(REPO_ROOT, ...file.split('/'))
  if (check) {
    if (readFileSync(target, 'utf8') !== text) {
      console.error(`${file} is stale; run pnpm generate:plugin-author-typings`)
      process.exitCode = 1
    }
  } else {
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, text)
    console.log(`wrote ${file}`)
  }
}
