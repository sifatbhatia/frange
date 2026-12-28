/** Shared smart-link parser for Interfrange (TypeScript: Lynx & Web).
 *
 * Recognizes:
 * - HTTPS URLs
 * - Windows drive paths (C:\..., C:/..., quoted paths with spaces)
 * - Project-relative paths (src/App.tsx:1526:8, ChatModel.swift#L821-L874)
 * - Unix absolute paths (/usr/local/bin/script.py:12)
 * - file:// URIs
 *
 * Rejects false positives: ratios (3:2), timestamps (17:12:13), ordinary prose,
 * UNC/network shares (\\server\share), and executable URL schemes.
 */

export type SmartSegment =
  | { kind: 'text'; text: string }
  | { kind: 'url'; text: string; url: string }
  | { kind: 'file'; text: string; path: string; line?: number; endLine?: number; column?: number }

const KNOWN_EXTS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'cs', 'xaml', 'csproj', 'sln',
  'swift', 'rs', 'go', 'java', 'kt', 'c', 'cpp', 'cc', 'h', 'hpp',
  'json', 'yaml', 'yml', 'toml', 'xml', 'html', 'htm', 'css', 'scss',
  'md', 'txt', 'csv', 'log', 'sh', 'bash', 'ps1', 'bat', 'cmd', 'sql',
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'heif', 'avif', 'svg',
  'mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'pdf', 'docx', 'xlsx', 'pptx',
])

const LINE_SPEC = '(?:#[Ll]\\d+(?:-[Ll]?\\d+)?|:\\d+(?::\\d+)?)'

const TOKEN_RE = new RegExp(
  [
    // 1. HTTPS URL
    '(https:\\/\\/[^\\s<>()\\[\\]"\'`]+)',
    // 2. file:// URI
    '(file:\\/\\/[^\\s<>()\\[\\]"\'`]+)',
    // Quotes delimit paths with spaces. A line anchor may sit after the closing quote.
    '"([^"\\r\\n<>|?*]+?\\.[A-Za-z0-9]{1,8}' + LINE_SPEC + '?)"(' + LINE_SPEC + ')?',
    // 4. Unquoted Windows drive path
    '([A-Za-z]:[\\\\/][^\\s<>()\\[\\]"\'`,;]+?\\.[A-Za-z0-9]{1,8}(?:#L\\d+(?:-L?\\d+)?|:\\d+(?::\\d+)?)?)',
    // 5. Project-relative or Unix path containing at least one slash and a known extension
    '((?:\\/[A-Za-z0-9._-]+)+\\.[A-Za-z0-9]{1,8}(?:#L\\d+(?:-L?\\d+)?|:\\d+(?::\\d+)?)?)',
    '((?:[A-Za-z0-9._-]+\\/)+[A-Za-z0-9._-]+\\.[A-Za-z0-9]{1,8}(?:#L\\d+(?:-L?\\d+)?|:\\d+(?::\\d+)?)?)',
    // 6. Bare filename with explicit line anchor (e.g. ChatModel.swift#L821-L874 or App.tsx:1526:8)
    '([A-Za-z0-9._-]+\\.[A-Za-z0-9]{1,8}(?:#L\\d+(?:-L?\\d+)?|:\\d+(?::\\d+)?))',
  ].join('|'),
  'g',
)

function stripTrailingPunctuation(raw: string): { core: string; trail: string } {
  let core = raw
  let trail = ''
  while (core.length > 0 && /[.,;:!?)]$/.test(core)) {
    // Keep closing paren if balanced inside the link (e.g. Wikipedia URLs)
    if (core.endsWith(')') && (core.match(/\(/g)?.length ?? 0) >= (core.match(/\)/g)?.length ?? 0)) {
      break
    }
    trail = core[core.length - 1] + trail
    core = core.slice(0, -1)
  }
  return { core, trail }
}

function parseLineSpec(raw: string): { path: string; line?: number; endLine?: number; column?: number } {
  const hashMatch = /^(.*?)#L(\d+)(?:-L?(\d+))?$/i.exec(raw)
  if (hashMatch) {
    return {
      path: hashMatch[1],
      line: Number(hashMatch[2]),
      endLine: hashMatch[3] ? Number(hashMatch[3]) : undefined,
    }
  }
  const colonMatch = /^(.*?):(\d+)(?::(\d+))?$/.exec(raw)
  if (colonMatch) {
    return {
      path: colonMatch[1],
      line: Number(colonMatch[2]),
      column: colonMatch[3] ? Number(colonMatch[3]) : undefined,
    }
  }
  return { path: raw }
}

function hasKnownExtension(filePath: string): boolean {
  const base = filePath.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return false
  return KNOWN_EXTS.has(base.slice(dot + 1).toLowerCase())
}

export function parseSmartLinks(input: string): SmartSegment[] {
  if (!input) return []
  const out: SmartSegment[] = []
  let lastIndex = 0
  TOKEN_RE.lastIndex = 0

  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(input)) !== null) {
    const start = match.index
    const rawMatched = match[0]
    // Avoid matching inside a larger word or scheme like javascript: or http://
    if (start > 0 && /[A-Za-z0-9_@/-]/.test(input[start - 1]) && !rawMatched.startsWith('"')) {
      continue
    }

    const pushText = (t: string) => {
      if (!t) return
      const prev = out[out.length - 1]
      if (prev && prev.kind === 'text') prev.text += t
      else out.push({ kind: 'text', text: t })
    }

    if (start > lastIndex) pushText(input.slice(lastIndex, start))

    if (match[1]) {
      const { core, trail } = stripTrailingPunctuation(match[1])
      out.push({ kind: 'url', text: core, url: core })
      pushText(trail)
    } else if (match[2]) {
      const { core, trail } = stripTrailingPunctuation(match[2])
      const spec = parseLineSpec(core)
      out.push({ kind: 'file', text: core, ...spec })
      pushText(trail)
    } else {
      const isQuoted = Boolean(match[3])
      const inner = match[3] ?? match[5] ?? match[6] ?? match[7] ?? match[8] ?? ''
      const { core, trail } = isQuoted ? { core: inner, trail: '' } : stripTrailingPunctuation(inner)
      const innerSpec = parseLineSpec(core)
      const outside = isQuoted ? match[4] : undefined
      const spec = outside ? parseLineSpec(innerSpec.path + outside) : innerSpec
      if (!spec.path.startsWith('\\\\') && !spec.path.startsWith('//') && hasKnownExtension(spec.path)) {
        if (isQuoted && !outside) pushText('"')
        out.push({ kind: 'file', text: outside ? rawMatched : core, ...spec })
        if (isQuoted && !outside) pushText('"')
        pushText(trail)
      } else {
        pushText(rawMatched)
      }
    }
    lastIndex = start + rawMatched.length
  }

  if (lastIndex < input.length) {
    const rest = input.slice(lastIndex)
    const prev = out[out.length - 1]
    if (prev && prev.kind === 'text') prev.text += rest
    else out.push({ kind: 'text', text: rest })
  }
  return out
}
