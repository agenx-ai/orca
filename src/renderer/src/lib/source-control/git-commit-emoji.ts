import githubShortcodes from 'emojibase-data/en/shortcodes/github.json'

let emojiByShortcode: Map<string, string> | undefined

/** Expand GitHub-style shortcodes in commit text, leaving unknown shortcodes intact. */
export function expandGitCommitEmoji(text: string): string {
  return text.replace(/:([a-z0-9_+-]+):/gi, (literal, shortcode: string) => {
    emojiByShortcode ??= new Map(
      Object.entries(githubShortcodes).flatMap(([hex, aliases]) => {
        const emoji = String.fromCodePoint(
          ...hex.split('-').map((part) => Number.parseInt(part, 16))
        )
        return (typeof aliases === 'string' ? [aliases] : aliases).map((alias) => [alias, emoji])
      })
    )
    return emojiByShortcode.get(shortcode.toLowerCase()) ?? literal
  })
}
