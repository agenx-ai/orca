import { describe, expect, it } from 'vitest'
import { computeTabLabelDescriptions, shortenPaths } from './tab-label-descriptions'

describe('shortenPaths', () => {
  it('matches VS Code shorten for posix paths', () => {
    expect(shortenPaths(['a', 'b'], '/')).toEqual(['a', 'b'])
    expect(shortenPaths(['a/b/c', 'd/b/c'], '/')).toEqual(['a/…', 'd/…'])
    expect(shortenPaths(['a', 'a/b', 'b'], '/')).toEqual(['a', 'a/b', 'b'])
    expect(shortenPaths(['', 'a', 'b', 'b/c', 'a/c'], '/')).toEqual(['./', 'a', 'b', 'b/c', 'a/c'])
    expect(
      shortenPaths(
        [
          'src/vs/workbench/parts/execution/electron-browser',
          'src/vs/workbench/parts/execution/electron-browser/something',
          'src/vs/workbench/parts/terminal/electron-browser'
        ],
        '/'
      )
    ).toEqual(['…/execution/electron-browser', '…/something', '…/terminal/…'])
  })

  it('keeps the root and drive prefixes of absolute paths', () => {
    expect(shortenPaths(['/home/a/src', '/home/b/src'], '/')).toEqual(['/home/a/…', '/home/b/…'])
    expect(shortenPaths(['C:\\x\\a', 'C:\\x\\b'], '\\')).toEqual(['C:\\…\\a', 'C:\\…\\b'])
  })
})

describe('computeTabLabelDescriptions', () => {
  const entry = (id: string, name: string, description: string, longDescription = description) => ({
    id,
    name,
    description,
    longDescription
  })

  it('describes only duplicated names with their shortest distinct parent', () => {
    const result = computeTabLabelDescriptions([
      entry('1', 'index.ts', 'src/api'),
      entry('2', 'index.ts', 'src/web'),
      entry('3', 'main.ts', 'src')
    ])
    expect([...result]).toEqual([
      ['1', '…/api'],
      ['2', '…/web']
    ])
  })

  it('falls back to absolute parents when relative ones collide', () => {
    const result = computeTabLabelDescriptions([
      entry('1', 'index.ts', 'src', '/repos/one/src'),
      entry('2', 'index.ts', 'src', '/repos/two/src')
    ])
    expect(result.get('1')).toBe('/repos/one/…')
    expect(result.get('2')).toBe('/repos/two/…')
  })

  it('leaves identical paths undescribed and marks the workspace root', () => {
    expect(
      computeTabLabelDescriptions([entry('1', 'a.ts', 'src'), entry('2', 'a.ts', 'src')]).size
    ).toBe(0)
    const result = computeTabLabelDescriptions([entry('1', 'a.ts', ''), entry('2', 'a.ts', 'lib')])
    expect(result.get('1')).toBe('./')
    expect(result.get('2')).toBe('lib')
  })
})
