/** Finds a passage whose lines differ from the file only in line ends or in one common indentation. Returns the file with the passage replaced, or why not. */
export function replacePassage(file: string, old: string, next: string): string | { error: string } {
  const eol = file.includes('\r\n') ? '\r\n' : '\n', lines = file.split(/\r?\n/), want = old.replace(/^\s*\n|\n\s*$/g, '').split(/\r?\n/), indent = (s: string): number => s.length - s.trimStart().length
  if (!want.some((l) => l.trim())) return { error: 'The passage was not found.' }
  const hits: { at: number; shift: string; cut: number }[] = []
  for (let i = 0; i + want.length <= lines.length; i++) {
    let shift: number | null = null, lead = '', ok = true
    for (let k = 0; k < want.length && ok; k++) {
      const a = lines[i + k]!, b = want[k]!
      if (a.trim() !== b.trim()) ok = false
      else if (b.trim()) { const d = indent(a) - indent(b); if (shift === null) { shift = d; lead = a.slice(0, Math.max(0, d)) } else if (d !== shift) ok = false }
    }
    if (ok) hits.push({ at: i, shift: lead, cut: Math.max(0, -(shift ?? 0)) })
  }
  if (hits.length > 1) return { error: `The passage occurs ${hits.length} times. Include more surrounding text.` }
  if (!hits.length) {
    const first = want.find((l) => l.trim().length > 5)?.trim(), near = first ? lines.findIndex((l) => l.trim() === first) : -1
    return { error: near < 0 ? 'The passage was not found. Read the file again.' : `The passage was not found. The file says from line ${near + 1}:\n${lines.slice(near, near + want.length + 2).join('\n')}` }
  }
  const { at, shift, cut } = hits[0]!, fresh = next.replace(/^\s*\n|\n\s*$/g, '').split(/\r?\n/).map((l) => (l.trim() ? shift + l.slice(Math.min(cut, indent(l))) : l))
  return [...lines.slice(0, at), ...(next.trim() ? fresh : []), ...lines.slice(at + want.length)].join(eol)
}
