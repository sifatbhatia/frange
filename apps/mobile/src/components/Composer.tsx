/**
 * The composer. Quiet by default: a hairline, an input, one arrow. Attachments appear
 * as small chips only while there are any. Anything can be attached — files from the
 * picker, photos, camera, and on web by pasting or dropping onto the window.
 */
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react'
import { Modal, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native'
import { ArrowUpIcon, PlusIcon, StopIcon } from './Icons'
import { colors, measure, radii, spacing, typography } from '../lib/theme'
import {
  AttachmentError,
  filesFromTransfer,
  formatSize,
  fromWebFile,
  pickFiles,
  pickPhotos,
  takePhoto,
  type Attachment,
} from '../lib/attachments'
import { bridge } from '../lib/bridge'
import { usePairing } from '../lib/pairing-context'

/** One shared row height so the +, the text line and the send arrow share a centre line. */
const ROW_H = 36

interface ComposerProps {
  running: boolean
  onSend: (text: string, attachments: Attachment[]) => void
  onStop: () => void
  placeholder?: string
}

interface Suggestion {
  text: string
  display: string
  meta?: string
}

export function Composer({ running, onSend, onStop, placeholder }: ComposerProps) {
  const { pairing } = usePairing()
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [menu, setMenu] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null)
  const [nativeHeight, setNativeHeight] = useState(ROW_H)
  const plusRef = useRef<ComponentRef<typeof Pressable>>(null)
  const [anchor, setAnchor] = useState({ x: 16, y: 0 })
  const { height: windowHeight } = useWindowDimensions()

  const add = useCallback(async (job: () => Promise<Attachment[]>) => {
    setMenu(false)
    setNotice(null)
    try {
      const next = await job()
      if (next.length) setAttachments(a => [...a, ...next])
    } catch (e) {
      setNotice(e instanceof AttachmentError ? e.message : `Couldn't attach that: ${(e as Error).message}`)
    }
  }, [])

  const addWebFiles = useCallback((files: File[]) => add(() => Promise.all(files.map(fromWebFile))), [add])

  // Web: paste anything, drop anything anywhere on the page.
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const el = inputRef.current as unknown as HTMLElement | null
    const onPaste = (e: ClipboardEvent) => {
      const files = filesFromTransfer(e.clipboardData)
      if (files.length) {
        e.preventDefault()
        void addWebFiles(files)
      }
    }
    let depth = 0
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
    const onEnter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDragging(true) } }
    const onLeave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setDragging(false) } }
    const onOver = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault() }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      void addWebFiles(filesFromTransfer(e.dataTransfer))
    }
    el?.addEventListener('paste', onPaste)
    document.addEventListener('dragenter', onEnter)
    document.addEventListener('dragleave', onLeave)
    document.addEventListener('dragover', onOver)
    document.addEventListener('drop', onDrop)
    return () => {
      el?.removeEventListener('paste', onPaste)
      document.removeEventListener('dragenter', onEnter)
      document.removeEventListener('dragleave', onLeave)
      document.removeEventListener('dragover', onOver)
      document.removeEventListener('drop', onDrop)
    }
  }, [addWebFiles])

  // Slash completions: `/mo…` → the gateway's own completer.
  useEffect(() => {
    if (!pairing || !text.startsWith('/') || text.includes('\n')) return
    let stale = false
    const timer = setTimeout(() => {
      bridge.completeSlash(pairing, text)
        .then(r => {
          if (stale) return
          setSuggestions((r.items ?? []).slice(0, 6).map(i => ({ text: i.text ?? '', display: i.display ?? i.text ?? '', meta: i.meta })))
        })
        .catch(() => { if (!stale) setSuggestions([]) })
    }, 140)
    return () => { stale = true; clearTimeout(timer) }
  }, [pairing, text])

  // Web: a textarea that starts at one line and grows with its content.
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const el = inputRef.current as unknown as HTMLTextAreaElement | null
    if (!el?.style) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(Math.max(el.scrollHeight, ROW_H), 160)}px`
  }, [text])

  const shown = text.startsWith('/') && !text.includes('\n') ? suggestions : []

  const canSend = !running && (text.trim().length > 0 || attachments.length > 0)

  const send = () => {
    if (!canSend) return
    onSend(text.trim(), attachments)
    setText('')
    setAttachments([])
    setNotice(null)
    setSuggestions([])
  }

  const applySuggestion = (s: Suggestion) => {
    setText(prev => {
      const cut = prev.lastIndexOf(' ') + 1
      const next = prev.startsWith('/') && !prev.includes(' ') ? s.text : prev.slice(0, cut) + s.text
      return next.endsWith(' ') ? next : `${next} `
    })
    inputRef.current?.focus()
  }

  return (
    <View style={styles.wrap}>
      {dragging && (
        <View pointerEvents="none" style={styles.drop}>
          <Text style={styles.dropText}>Drop to attach</Text>
        </View>
      )}
      {shown.length > 0 && (
        <View style={styles.suggest}>
          {shown.map(s => (
            <Pressable key={s.text + s.display} onPress={() => applySuggestion(s)} style={styles.suggestRow}>
              <Text style={styles.suggestText}>{s.display}</Text>
              {!!s.meta && <Text style={styles.suggestMeta} numberOfLines={1}>{s.meta}</Text>}
            </Pressable>
          ))}
        </View>
      )}
      <Modal transparent visible={menu} animationType="fade" onRequestClose={() => setMenu(false)}>
        <Pressable style={styles.backdrop} onPress={() => setMenu(false)}>
          <View style={[styles.menu, { left: anchor.x, bottom: windowHeight - anchor.y + 8 }]}>
            <Pressable style={styles.menuRow} onPress={() => add(pickFiles)}><Text style={styles.menuText}>File</Text></Pressable>
            <Pressable style={styles.menuRow} onPress={() => add(pickPhotos)}><Text style={styles.menuText}>Photo</Text></Pressable>
            {Platform.OS !== 'web' && (
              <Pressable style={styles.menuRow} onPress={() => add(takePhoto)}><Text style={styles.menuText}>Camera</Text></Pressable>
            )}
          </View>
        </Pressable>
      </Modal>
      {attachments.length > 0 && (
        <View style={styles.chips}>
          {attachments.map(a => (
            <Pressable key={a.id} onPress={() => setAttachments(list => list.filter(x => x.id !== a.id))} style={styles.chip}>
              <Text style={styles.chipName} numberOfLines={1}>{a.name}</Text>
              <Text style={styles.chipMeta}>{formatSize(a.size)}</Text>
              <Text style={styles.chipX}>×</Text>
            </Pressable>
          ))}
        </View>
      )}
      {!!notice && <Text style={styles.notice}>{notice}</Text>}
      <View style={styles.row}>
        <Pressable
          ref={plusRef}
          onPress={() => plusRef.current?.measureInWindow((x, y) => { setAnchor({ x, y }); setMenu(true) })}
          hitSlop={8}
          style={styles.side}
          accessibilityLabel="Attach"
        >
          <PlusIcon color={colors.textDim} />
        </Pressable>
        <TextInput
          ref={inputRef}
          style={[styles.input, Platform.OS !== 'web' && { height: nativeHeight }]}
          value={text}
          onChangeText={setText}
          placeholder={placeholder ?? 'Message'}
          placeholderTextColor={colors.textFaint}
          multiline
          numberOfLines={1}
          autoCorrect
          onContentSizeChange={Platform.OS === 'web' ? undefined : e => setNativeHeight(Math.min(160, Math.max(ROW_H, e.nativeEvent.contentSize.height)))}
          onKeyPress={(e: any) => {
            if (Platform.OS === 'web' && e.nativeEvent.key === 'Enter' && !e.nativeEvent.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault?.()
              send()
            }
          }}
        />
        {running ? (
          <Pressable onPress={onStop} hitSlop={8} style={styles.side} accessibilityLabel="Stop">
            <StopIcon color={colors.textDim} />
          </Pressable>
        ) : (
          <Pressable onPress={send} disabled={!canSend} hitSlop={8} style={[styles.side, !canSend && styles.off]} accessibilityLabel="Send">
            <ArrowUpIcon color={colors.action} />
          </Pressable>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    maxWidth: measure + spacing.lg * 2,
    alignSelf: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.bg,
  },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  side: { width: ROW_H, height: ROW_H, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    ...typography.body,
    color: colors.textBright,
    lineHeight: 26,
    paddingVertical: 5,
    minHeight: ROW_H,
    maxHeight: 160,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  off: { opacity: 0.25 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingBottom: spacing.sm },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    maxWidth: '100%',
  },
  chipName: { ...typography.small, color: colors.text, flexShrink: 1 },
  chipMeta: { ...typography.small, fontSize: 12, color: colors.textFaint },
  chipX: { color: colors.textDim, fontSize: 16, lineHeight: 18 },
  notice: { ...typography.small, color: colors.warn, paddingBottom: spacing.sm },
  drop: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    top: -120,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.actionDim,
    borderRadius: radii.lg,
    opacity: 0.96,
    zIndex: 5,
  },
  dropText: { ...typography.body, color: colors.action },
  backdrop: { flex: 1, backgroundColor: 'rgba(16,15,15,0.35)' },
  menu: {
    position: 'absolute',
    backgroundColor: colors.bgRaised,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingVertical: spacing.xs,
    minWidth: 140,
  },
  menuRow: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm + 2 },
  menuText: { ...typography.body, fontSize: 15, color: colors.text },
  suggest: { paddingBottom: spacing.sm },
  suggestRow: { flexDirection: 'row', gap: spacing.md, paddingVertical: 5 },
  suggestText: { ...typography.small, color: colors.action, fontFamily: Platform.OS === 'web' ? 'ui-monospace, Menlo, monospace' : undefined },
  suggestMeta: { ...typography.small, color: colors.textFaint, flex: 1 },
})
