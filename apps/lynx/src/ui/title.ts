/**
 * Title hygiene for conversation naming. Both functions are pure and total: anything
 * they cannot vouch for is null, never a half-cleaned string.
 */

const THINK_BLOCK = /<think>[\s\S]*?<\/think>/gi

/** Strip a model's reasoning-era decorations from a proposed title, or reject it. */
export function cleanTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let text = value.replace(THINK_BLOCK, ' ')
  // An unclosed think block means the visible text is truncated reasoning, not a title.
  if (/<\/?think/i.test(text)) return null
  text = text.trim()
  // Wrapping markdown or quote pairs around the whole string are decoration, not
  // content — they may also hide a "Title:" scaffold, so the two strip in alternation.
  let previous = ''
  while (previous !== text) {
    previous = text
    text = text.replace(/^(?:\*\*|__|[*_`"“'‘])+/, '').replace(/(?:\*\*|__|[*_`"”'’])+$/, '').trim()
    text = text.replace(/^title\s*:\s*/i, '').trim()
  }
  if (!text || text.length > 64) return null
  if (/[\r\n]/.test(text)) return null
  // Residual markup says the model answered with formatted prose, not a title.
  if (/[<>()[\]`*_#|]/.test(text)) return null
  return text
}

const GENERIC = /^(?:ok(?:ay)?|thanks(?:\s+you)?|yes|yep|yeah|no|nope|sure|hi+|hello|hey|yo|lol|hm+|k+|right|exactly|perfect|great|good|nice|cool|fine|please|continue|go ahead)[\s!.…]*$/i

function stripUnsafe(text: string): string {
  return text
    .replace(/!?\[[^\]]*\]\(frange-media:[^\s)]+\)/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b\S+@\S+\.\S+\b/g, ' ')
    .replace(/(?:[A-Za-z]:\\[\w\-.\\]+|(?:^|\s)\/[\w\-./]+)/g, ' ')
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4,})+\b/gi, ' ')
    .replace(/\b[0-9a-f]{16,}\b/gi, ' ')
    .replace(/[`*_#>|\[\](){}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Last-resort title from the transcript input itself (`user: …` / `assistant: …` lines).
 * Only the most recent meaningful user line is eligible; anything that could leak an
 * identifier or read as a thumbs-up is rejected rather than saved.
 */
export function localTitle(input: string): string | null {
  const userLines = input.split('\n')
    .filter(line => line.startsWith('user: '))
    .map(line => line.slice('user: '.length))
  for (let index = userLines.length - 1; index >= 0; index--) {
    const cleaned = stripUnsafe(userLines[index]).replace(/[.?!,;:]+$/, '').trim()
    if (cleaned.length < 4 || GENERIC.test(cleaned)) continue
    const words = cleaned.split(' ').filter(Boolean).slice(0, 6)
    let title = words.join(' ')
    if (title.length > 64) title = title.slice(0, 64).trimEnd()
    if (!title || GENERIC.test(title)) continue
    return title.charAt(0).toUpperCase() + title.slice(1)
  }
  return null
}
