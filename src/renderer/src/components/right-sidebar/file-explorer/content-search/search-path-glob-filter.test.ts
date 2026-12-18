import { describe, expect, it } from 'vitest'
import { matchesSearchPathFilters } from './search-path-glob-filter'

type GlobCase = {
  name: string
  path: string
  includePattern?: string
  excludePattern?: string
  caseInsensitive?: boolean
  expected: boolean
}

const RG_PARITY_CASES: readonly GlobCase[] = [
  // Default .git exclusion
  { name: 'excludes .git itself', path: '.git', expected: false },
  { name: 'excludes files inside .git', path: '.git/config', expected: false },
  { name: 'keeps normal file with no filters', path: 'src/a.ts', expected: true },

  // Leading `./` vs `/` anchoring (rg treats `./` literally)
  {
    name: 'include ./src/** yields 0 hits in rg',
    path: 'src/a.ts',
    includePattern: './src/**',
    expected: false
  },
  {
    name: 'exclude ./src/** does not exclude src/a.ts in rg',
    path: 'src/a.ts',
    excludePattern: './src/**',
    expected: true
  },
  {
    name: 'include /src/** matches anchored root path',
    path: 'src/sub/b.ts',
    includePattern: '/src/**',
    expected: true
  },
  {
    name: 'include //src/** yields 0 hits (only one leading slash stripped)',
    path: 'src/a.ts',
    includePattern: '//src/**',
    expected: false
  },
  {
    name: 'include /a.ts only matches root-level a.ts',
    path: 'src/a.ts',
    includePattern: '/a.ts',
    expected: false
  },
  {
    name: 'include /root.ts matches root-level root.ts',
    path: 'root.ts',
    includePattern: '/root.ts',
    expected: true
  },

  // Trailing-slash directory globs: 0 hits for files in include, prune dirs in exclude
  {
    name: 'directory include src/ does not match files',
    path: 'src/a.ts',
    includePattern: 'src/',
    expected: false
  },
  {
    name: 'directory include src/**/ does not match files',
    path: 'src/sub/b.ts',
    includePattern: 'src/**/',
    expected: false
  },
  {
    name: 'directory include src/*/ does not match files',
    path: 'src/sub/b.ts',
    includePattern: 'src/*/',
    expected: false
  },
  {
    name: 'directory include dist/ does not match files',
    path: 'dist/bundle.js',
    includePattern: 'dist/',
    expected: false
  },
  {
    name: 'bare include dist only matches file named dist',
    path: 'dist/bundle.js',
    includePattern: 'dist',
    expected: false
  },
  {
    name: 'bare include dist matches file named dist',
    path: 'src/dist',
    includePattern: 'dist',
    expected: true
  },
  {
    name: 'directory exclude src/ prunes files inside src',
    path: 'src/a.ts',
    excludePattern: 'src/',
    expected: false
  },
  {
    name: 'directory exclude src/**/ keeps direct child of src',
    path: 'src/a.ts',
    excludePattern: 'src/**/',
    expected: true
  },
  {
    name: 'directory exclude src/**/ prunes nested subdir',
    path: 'src/sub/b.ts',
    excludePattern: 'src/**/',
    expected: false
  },
  {
    name: 'directory exclude src/*/ keeps direct child of src',
    path: 'src/a.ts',
    excludePattern: 'src/*/',
    expected: true
  },
  {
    name: 'directory exclude src/*/ prunes nested subdir',
    path: 'src/sub/b.ts',
    excludePattern: 'src/*/',
    expected: false
  },
  {
    name: 'directory exclude dist/ prunes nested dist dir',
    path: 'pkg/dist/bundle.js',
    excludePattern: 'dist/',
    expected: false
  },
  {
    name: 'directory exclude dist/ keeps file named dist',
    path: 'src/dist',
    excludePattern: 'dist/',
    expected: true
  },
  {
    name: 'anchored exclude /dist/ only prunes root dist',
    path: 'pkg/dist/bundle.js',
    excludePattern: '/dist/',
    expected: true
  },
  {
    name: 'anchored exclude /dist/ prunes root dist',
    path: 'dist/bundle.js',
    excludePattern: '/dist/',
    expected: false
  },
  {
    name: 'double trailing slash src// does not exclude src',
    path: 'src/a.ts',
    excludePattern: 'src//',
    expected: true
  },
  {
    name: 'bare exclude dist prunes dir and file named dist',
    path: 'dist/bundle.js',
    excludePattern: 'dist',
    expected: false
  },
  {
    name: 'bare exclude dist excludes file named dist',
    path: 'src/dist',
    excludePattern: 'dist',
    expected: false
  },
  {
    name: 'anchored path exclude src/gen prunes subtree',
    path: 'src/gen/out.ts',
    excludePattern: 'src/gen',
    expected: false
  },

  // Double-star semantics: only standalone `**` segments cross `/`
  { name: 'non-segment a**b matches axb', path: 'axb', includePattern: 'a**b', expected: true },
  {
    name: 'non-segment a**b does not cross /',
    path: 'a/x/b',
    includePattern: 'a**b',
    expected: false
  },
  {
    name: 'non-segment a/b**c matches a/bc',
    path: 'a/bc',
    includePattern: 'a/b**c',
    expected: true
  },
  {
    name: 'non-segment a/b**c does not cross /',
    path: 'a/b/x/c',
    includePattern: 'a/b**c',
    expected: false
  },
  {
    name: 'non-segment a/**b does not cross /',
    path: 'a/x/y/b',
    includePattern: 'a/**b',
    expected: false
  },
  { name: 'non-segment a/**b matches a/xb', path: 'a/xb', includePattern: 'a/**b', expected: true },
  {
    name: 'triple star a/***/b does not match 2 middle segments',
    path: 'a/x/y/b',
    includePattern: 'a/***/b',
    expected: false
  },
  {
    name: 'triple star a/***/b matches 1 middle segment',
    path: 'a/x/b',
    includePattern: 'a/***/b',
    expected: true
  },
  {
    name: 'non-segment exclude !a**b does not exclude a/x/b',
    path: 'a/x/b',
    excludePattern: 'a**b',
    expected: true
  },
  {
    name: 'non-segment exclude !a**b excludes axb',
    path: 'axb',
    excludePattern: 'a**b',
    expected: false
  },
  {
    name: 'standalone src/**/a.ts matches 0 middle segments',
    path: 'src/a.ts',
    includePattern: 'src/**/a.ts',
    expected: true
  },
  {
    name: 'standalone src/**/a.ts matches nested segments',
    path: 'src/x/y/a.ts',
    includePattern: 'src/**/a.ts',
    expected: true
  },
  {
    name: 'standalone **/a.ts matches nested a.ts',
    path: 'src/a.ts',
    includePattern: '**/a.ts',
    expected: true
  },
  {
    name: 'standalone src/** matches nested files',
    path: 'src/nested/a.ts',
    includePattern: 'src/**',
    expected: true
  },
  {
    name: 'standalone src/** does not match other dirs',
    path: 'other/a.ts',
    includePattern: 'src/**',
    expected: false
  },

  // Braces, escapes, negation, rule ordering, and directory pruning
  {
    name: 'brace alternation matches tsx',
    path: 'src/a.tsx',
    includePattern: '*.{ts,tsx}',
    expected: true
  },
  {
    name: 'escaped brackets match literal [id]',
    path: 'src/[id]/page.tsx',
    includePattern: 'src/\\[id\\]/**',
    expected: true
  },
  {
    name: 'include with negation excludes test file',
    path: 'src/a.test.ts',
    includePattern: '*.ts, !*.test.ts',
    expected: false
  },
  {
    name: 'include with negation keeps non-test file',
    path: 'src/a.ts',
    includePattern: '*.ts, !*.test.ts',
    expected: true
  },
  {
    name: 'negated dir prunes even if file rule follows',
    path: 'src/a.ts',
    includePattern: '!src/, src/a.ts',
    expected: false
  },
  {
    name: 're-included dir allows subsequent file rule',
    path: 'src/a.ts',
    includePattern: '!src/, src/, *.ts',
    expected: true
  },
  {
    name: 'file rule overrides earlier file negation',
    path: 'src/a.ts',
    includePattern: '!src/a.ts, src/a.ts',
    expected: true
  },
  {
    name: 'later exclude dir prunes included file under it',
    path: 'src/sub/b.ts',
    includePattern: 'src/sub/b.ts',
    excludePattern: 'src/',
    expected: false
  },

  // Case sensitivity
  {
    name: 'case sensitive mismatch',
    path: 'SRC/App.TS',
    includePattern: 'src/*.ts',
    caseInsensitive: false,
    expected: false
  },
  {
    name: 'case insensitive match for Windows roots',
    path: 'SRC/App.TS',
    includePattern: 'src/*.ts',
    caseInsensitive: true,
    expected: true
  }
]

describe('matchesSearchPathFilters (ripgrep glob parity)', () => {
  it.each(RG_PARITY_CASES)(
    '$name',
    ({ path, includePattern, excludePattern, caseInsensitive, expected }) => {
      expect(
        matchesSearchPathFilters(path, { includePattern, excludePattern, caseInsensitive })
      ).toBe(expected)
    }
  )
})
