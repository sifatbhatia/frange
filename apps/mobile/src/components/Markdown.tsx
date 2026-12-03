/**
 * A small markdown renderer tuned for streaming model output and a calm reading
 * surface: paragraphs, headings, lists, quotes, tables, rules, fenced code with copy,
 * and inline code/bold/italic/strike/links. Unterminated constructs (a fence still
 * streaming in) render as what they are going to be, never as raw syntax.
 */
import { memo, useCallback, useMemo, useState, type ReactNode } from 'react'
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { colors, radii, spacing, typography } from '../lib/theme'
import { copyText } from '../lib/clipboard'
import { usePairing } from '../lib/pairing-context'
import { mediaTagLine, openMediaLink } from '../lib/media'
import { MediaBlock } from './MediaBlock'
import { GenerativeUIActivityView } from './chat/GenerativeUIActivityView'

type Block =
  | { t: 'p'; text: string }
  | { t: 'h'; level: number; text: string }
  | { t: 'code'; lang: string; text: string }
  | { t: 'quote'; text: string }
  | { t: 'ul'; items: string[] }
  | { t: 'ol'; items: string[]; start: number }
  | { t: 'table'; head: string[]; rows: string[][] }
  | { t: 'hr' }

const FENCE = /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/
const isTableSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes('-')
const splitRow = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    const fence = line.match(FENCE)
    if (fence) {
      const marker = fence[1][0]
      const buf: string[] = []
      i++
      while (i < lines.length && !new RegExp(`^\\s*${marker}{3,}\\s*$`).test(lines[i])) buf.push(lines[i++])
      i++
      out.push({ t: 'code', lang: fence[2], text: buf.join('\n') })
      continue
    }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (h) { out.push({ t: 'h', level: h[1].length, text: h[2] }); i++; continue }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push({ t: 'hr' }); i++; continue }

    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = splitRow(line)
      const rows: string[][] = []
      i += 2
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]))
      out.push({ t: 'table', head, rows })
      continue
    }
    if (/^\s*>/.test(line)) {
      const buf: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''))
      out.push({ t: 'quote', text: buf.join('\n') })
      continue
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i])) {
        const m = lines[i].match(/^\s*[-*+]\s+(.*)$/)
        if (m) items.push(m[1])
        else if (/^\s{2,}\S/.test(lines[i]) && items.length) items[items.length - 1] += `\n${lines[i].trim()}`
        else break
        i++
      }
      out.push({ t: 'ul', items })
      continue
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = []
      const start = Number(line.match(/^\s*(\d+)/)?.[1] ?? 1)
      while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i])) {
        const m = lines[i].match(/^\s*\d+[.)]\s+(.*)$/)
        if (m) items.push(m[1])
        else if (/^\s{2,}\S/.test(lines[i]) && items.length) items[items.length - 1] += `\n${lines[i].trim()}`
        else break
        i++
      }
      out.push({ t: 'ol', items, start })
      continue
    }
    const buf: string[] = []
    while (
      i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !/^(#{1,6})\s/.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i]) && !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))
    ) buf.push(lines[i++])
    out.push({ t: 'p', text: buf.join('\n') })
  }
  return out
}

const INLINE = /(`+)([^`]+?)\1|\*\*([^*]+?)\*\*|__([^_]+?)__|~~([^~]+?)~~|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>)]+[^\s<>).,;:!?'"])/g

function openUrl(url: string) {
  if (/^(https?:|mailto:)/i.test(url)) Linking.openURL(url).catch(() => {})
}

function renderInline(src: string, keyPrefix = '', onLink: (url: string) => void = openUrl): ReactNode[] {
  const nodes: ReactNode[] = []
  let last = 0
  let k = 0
  for (const m of src.matchAll(INLINE)) {
    const at = m.index ?? 0
    if (at > last) nodes.push(src.slice(last, at))
    const key = `${keyPrefix}${k++}`
    if (m[2] !== undefined) nodes.push(<Text key={key} style={styles.inlineCode}>{m[2]}</Text>)
    else if (m[3] !== undefined || m[4] !== undefined) nodes.push(<Text key={key} style={styles.bold}>{renderInline(m[3] ?? m[4], `${key}.`, onLink)}</Text>)
    else if (m[5] !== undefined) nodes.push(<Text key={key} style={styles.strike}>{m[5]}</Text>)
    else if (m[6] !== undefined || m[7] !== undefined) nodes.push(<Text key={key} style={styles.italic}>{renderInline(m[6] ?? m[7], `${key}.`, onLink)}</Text>)
    else if (m[8] !== undefined) nodes.push(<Text key={key} style={styles.link} onPress={() => onLink(m[9])}>{m[8]}</Text>)
    else if (m[10] !== undefined) nodes.push(<Text key={key} style={styles.link} onPress={() => onLink(m[10])}>{m[10]}</Text>)
    last = at + m[0].length
  }
  if (last < src.length) nodes.push(src.slice(last))
  return nodes
}

const PREVIEWABLE = new Set(['html', 'htm', 'svg'])

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const previewable = PREVIEWABLE.has(lang.trim().toLowerCase())
  const previewContent = useMemo(() => ({ status: 'ready', html: text, css: '', initialHeight: 360 }), [text])
  const copy = async () => {
    await copyText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }
  return (
    <View style={styles.codeWrap}>
      <View style={styles.codeBar}>
        <Text style={styles.codeLang}>{lang || 'text'}</Text>
        <View style={styles.codeActions}>
          {previewable ? (
            <Pressable onPress={() => setPreviewing(p => !p)} hitSlop={8}>
              <Text style={[styles.codeCopy, styles.codePreview]}>{previewing ? 'hide preview' : 'preview'}</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={copy} hitSlop={8}>
            <Text style={styles.codeCopy}>{copied ? 'copied' : 'copy'}</Text>
          </Pressable>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.codeScroll}>
        <Text selectable style={styles.code}>{text}</Text>
      </ScrollView>
      {previewing ? <GenerativeUIActivityView activityType="open-generative-ui" content={previewContent} /> : null}
    </View>
  )
}

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tableScroll}>
      <View>
        <View style={styles.tr}>
          {head.map((c, i) => <Text key={i} style={[styles.td, styles.th]}>{renderInline(c)}</Text>)}
        </View>
        {rows.map((r, ri) => (
          <View key={ri} style={styles.tr}>
            {head.map((_, ci) => <Text key={ci} selectable style={styles.td}>{renderInline(r[ci] ?? '')}</Text>)}
          </View>
        ))}
      </View>
    </ScrollView>
  )
}

function MarkdownImpl({ children }: { children: string }) {
  const blocks = useMemo(() => parseBlocks(children), [children])
  const { pairing } = usePairing()
  const onLink = useCallback(
    (url: string) => {
      if (url.startsWith('frange-media:')) {
        if (pairing) void openMediaLink(pairing, url)
      } else openUrl(url)
    },
    [pairing],
  )
  return (
    <View style={styles.root}>
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'p': {
            const media = Platform.OS === 'web' ? mediaTagLine(b.text) : null
            if (media) return <MediaBlock key={i} media={media.ref} name={media.name} />
            return <Text key={i} selectable style={styles.p}>{renderInline(b.text, '', onLink)}</Text>
          }
          case 'h':
            return <Text key={i} selectable style={[styles.p, styles.h, b.level <= 2 ? styles.h1 : null]}>{renderInline(b.text, '', onLink)}</Text>
          case 'code':
            return <CodeBlock key={i} lang={b.lang} text={b.text} />
          case 'quote':
            return <View key={i} style={styles.quote}><Text selectable style={[styles.p, styles.quoteText]}>{renderInline(b.text, '', onLink)}</Text></View>
          case 'ul':
          case 'ol':
            return (
              <View key={i} style={styles.list}>
                {b.items.map((it, j) => (
                  <View key={j} style={styles.li}>
                    <Text style={styles.bullet}>{b.t === 'ul' ? '–' : `${b.start + j}.`}</Text>
                    <Text selectable style={[styles.p, styles.liText]}>{renderInline(it, `${i}.${j}.`, onLink)}</Text>
                  </View>
                ))}
              </View>
            )
          case 'table':
            return <Table key={i} head={b.head} rows={b.rows} />
          case 'hr':
            return <View key={i} style={styles.hr} />
        }
      })}
    </View>
  )
}

export const Markdown = memo(MarkdownImpl)

const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' })

const styles = StyleSheet.create({
  root: { gap: spacing.md },
  p: { ...typography.body, color: colors.text },
  h: { fontWeight: '500', color: colors.textBright, marginTop: spacing.xs },
  h1: { fontSize: 20, lineHeight: 28 },
  bold: { fontWeight: '600', color: colors.textBright },
  italic: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through', color: colors.textDim },
  link: { color: colors.link, textDecorationLine: 'underline', textDecorationColor: colors.borderStrong },
  inlineCode: { fontFamily: mono, fontSize: 14.5, color: colors.textBright, backgroundColor: colors.bgRaised },
  codeWrap: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.bgRaised, overflow: 'hidden' },
  codeBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  codeLang: { ...typography.small, fontSize: 12, color: colors.textFaint },
  codeCopy: { ...typography.small, fontSize: 12, color: colors.textDim },
  codeActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  codePreview: { color: colors.link },
  codeScroll: { padding: spacing.md, paddingTop: spacing.xs },
  code: { fontFamily: mono, fontSize: 13, lineHeight: 20, color: colors.text },
  quote: { borderLeftWidth: 1, borderLeftColor: colors.borderStrong, paddingLeft: spacing.md },
  quoteText: { color: colors.textDim },
  list: { gap: spacing.xs },
  li: { flexDirection: 'row', gap: spacing.sm },
  bullet: { ...typography.body, color: colors.textFaint, minWidth: 18 },
  liText: { flex: 1 },
  hr: { height: 1, backgroundColor: colors.border, marginVertical: spacing.xs },
  tableScroll: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg },
  tr: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.border },
  td: { ...typography.small, color: colors.text, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minWidth: 96 },
  th: { color: colors.textDim, fontWeight: '500' },
})
