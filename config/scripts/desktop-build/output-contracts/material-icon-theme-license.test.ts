import { build as viteBuild } from 'vite'
import { describe, expect, it } from 'vitest'

describe('Material icon theme license in renderer bundle output', () => {
  it('emits the MIT copyright and license text in the built renderer chunk', async () => {
    const virtualEntry = '\0virtual-material-icon-theme-license'
    const result = await viteBuild({
      configFile: false,
      logLevel: 'silent',
      plugins: [
        {
          name: 'virtual-material-icon-theme-license',
          resolveId(id) {
            return id === virtualEntry ? virtualEntry : null
          },
          load(id) {
            if (id !== virtualEntry) {
              return null
            }
            return `import { activateBuiltInIconTheme } from './src/renderer/src/store/plugins/appearance/plugin-icon-themes.ts'
export const activeTheme = activateBuiltInIconTheme()
`
          }
        }
      ],
      build: {
        write: false,
        target: 'es2022',
        minify: 'oxc',
        rollupOptions: {
          input: virtualEntry,
          preserveEntrySignatures: 'strict'
        }
      }
    })

    const chunks = (Array.isArray(result) ? result : [result])
      .flatMap((entry) => ('output' in entry ? entry.output : []))
      .filter((item) => item.type === 'chunk')
    expect(chunks.length).toBeGreaterThan(0)
    const code = chunks.map((chunk) => chunk.code).join('\n')
    expect(code).toContain('The MIT License (MIT)')
    expect(code).toContain('Copyright (c) 2025 Material Extensions')
    expect(code).toContain('Permission is hereby granted, free of charge')
  })
})
