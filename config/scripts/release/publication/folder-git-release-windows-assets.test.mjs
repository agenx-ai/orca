import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const WORKFLOW = parseYaml(
  readFileSync(join(REPO_ROOT, '.github/workflows/folder-git-release.yml'), 'utf8')
)
const REQUIRED_WINDOWS_ASSETS = [
  'orca-windows-setup.exe',
  'orca-windows-setup.exe.blockmap',
  'latest.yml',
  'stable.yml'
]

function findStep(jobName, stepName) {
  const steps = WORKFLOW.jobs?.[jobName]?.steps ?? []
  const index = steps.findIndex((step) => step.name === stepName)
  if (index === -1) {
    throw new Error(`Missing step "${stepName}" in job ${jobName}`)
  }
  return { index, step: steps[index] }
}

describe('folder-git-release Windows assets', () => {
  it('copies latest.yml to stable.yml before uploading all four assets and publishes only after the windows job', () => {
    const packageStep = findStep('windows', 'Package Windows x64')
    const uploadStep = findStep(
      'windows',
      'Upload the Windows installer and update manifests to the draft'
    )
    const publishStep = findStep('release-publish', 'Publish the draft release')
    expect(packageStep.index).toBeLessThan(uploadStep.index)
    expect(packageStep.step.run).toContain(
      "Copy-Item -LiteralPath 'dist/latest.yml' -Destination 'dist/stable.yml' -Force"
    )
    const exeCheck = packageStep.step.run.indexOf("Test-Path 'dist/win-unpacked/Orca.exe'")
    const templateCheck = packageStep.step.run.indexOf(
      "Test-Path 'dist/win-unpacked/resources/orcad-template/orcad-template.json'"
    )
    const copyIndex = packageStep.step.run.indexOf('Copy-Item')
    expect(exeCheck).toBeGreaterThanOrEqual(0)
    expect(templateCheck).toBeGreaterThanOrEqual(0)
    expect(copyIndex).toBeGreaterThan(exeCheck)
    expect(copyIndex).toBeGreaterThan(templateCheck)
    expect(uploadStep.step['continue-on-error']).not.toBe(true)
    const uploadCommand = uploadStep.step.run
      .replace(/\\\r?\n/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    expect(uploadCommand).toContain(
      'gh release upload "$GITHUB_REF_NAME" --repo "$GITHUB_REPOSITORY" --clobber dist/orca-windows-setup.exe dist/orca-windows-setup.exe.blockmap dist/latest.yml dist/stable.yml'
    )
    expect(uploadStep.step.run).not.toMatch(/\|\|\s*true/)
    for (const asset of REQUIRED_WINDOWS_ASSETS) {
      expect(uploadStep.step.run).toContain(`dist/${asset}`)
    }
    expect(WORKFLOW.jobs['release-publish'].needs).toEqual(['windows'])
    expect(WORKFLOW.jobs['release-publish']['continue-on-error']).not.toBe(true)
    expect(publishStep.step['continue-on-error']).not.toBe(true)
    expect(publishStep.step.run).toContain('--draft=false')
  })

  it('keeps the draft unpublished when a required Windows asset is missing', () => {
    const packageStep = findStep('windows', 'Package Windows x64')
    const uploadStep = findStep(
      'windows',
      'Upload the Windows installer and update manifests to the draft'
    )
    const releasePublish = WORKFLOW.jobs['release-publish']
    const publishStep = findStep('release-publish', 'Publish the draft release')
    expect(packageStep.step.run).toMatch(
      /if \(-not \(Test-Path 'dist\/win-unpacked\/Orca\.exe'\)\) \{\s*throw/
    )
    expect(uploadStep.step.run).toContain('dist/stable.yml')
    expect(uploadStep.step.run).not.toContain('|| true')
    expect(uploadStep.step['continue-on-error']).not.toBe(true)
    expect(releasePublish.needs).toEqual(['windows'])
    expect(releasePublish.if).toBeUndefined()
    expect(publishStep.step.if).toBeUndefined()
    expect(publishStep.step['continue-on-error']).not.toBe(true)
  })
})
