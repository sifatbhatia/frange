/**
 * The composer: one rounded pill. Text on top, `+` bottom-left, a round send button
 * bottom-right. Attachments sit inside the pill as small chips. Anything can be attached —
 * files, photos, camera, and on web by pasting or dropping onto the window.
 */
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react'
import Animated from 'react-native-reanimated'
import { POP_IN } from '../lib/motion'
import { Press } from './Press'
import { Modal, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native'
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
import { ArrowUpIcon, PlusIcon, StopIcon } from './Icons'

/** The text line and the buttons share one row height so their centres coincide. */
const LINE_H = 28
const BTN = 36

interface ComposerProps {
  running: boolean
  onSend: (text: string, attachments: Attachment[]) => void
  onStop: () => void
  placeholder?: string
  /** Shown under the text while a steer can still be turned into a redirect. */
  steerHint?: string | null
  onRedirect?: () => void
}

interface Suggestion {
  text: string
  display: string
  meta?: string
}

export function Composer({ running, onSend, onStop, placeholder, steerHint, onRedirect }: ComposerProps) {
  const { pairing } = usePairing()
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [menu, setMenu] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null)
  const [nativeHeight, setNativeHeight] = useState(LINE_H)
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
    el.style.height = `${Math.min(Math.max(el.scrollHeight, LINE_H), 200)}px`
  }, [text])

  const shown = text.startsWith('/') && !text.includes('\n') ? suggestions : []
  const hasText = text.trim().length > 0
  // While a reply runs, typed text steers it; files wait until it has finished.
  const canSend = hasText || (!running && attachments.length > 0)

  const send = () => {
    if (!canSend) return
    if (running && attachments.length > 0) {
      setNotice('Files can be sent once the reply has finished.')
      return
    }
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
      <Modal transparent visible={menu} animationType="none" onRequestClose={() => setMenu(false)}>
        <Pressable style={styles.backdrop} onPress={() => setMenu(false)}>
          <Animated.View entering={POP_IN} style={[styles.menu, { left: anchor.x, bottom: windowHeight - anchor.y + 10, transformOrigin: 'bottom left' }]}>
            <Pressable style={styles.menuRow} onPress={() => add(pickFiles)}><Text style={styles.menuText}>File</Text></Pressable>
            <Pressable style={styles.menuRow} onPress={() => add(pickPhotos)}><Text style={styles.menuText}>Photo</Text></Pressable>
            {Platform.OS !== 'web' && (
              <Pressable style={styles.menuRow} onPress={() => add(takePhoto)}><Text style={styles.menuText}>Camera</Text></Pressable>
            )}
          </Animated.View>
        </Pressable>
      </Modal>

      <View style={styles.pill}>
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
        {running && !!steerHint && (
          <Pressable onPress={onRedirect} hitSlop={6}>
            <Text style={styles.notice}>{steerHint}</Text>
          </Pressable>
        )}
        <TextInput
          ref={inputRef}
          style={[styles.input, Platform.OS !== 'web' && { height: nativeHeight }]}
          value={text}
          onChangeText={setText}
          placeholder={placeholder ?? 'Message'}
          placeholderTextColor={colors.textDim}
          multiline
          numberOfLines={1}
          autoCorrect
          onContentSizeChange={Platform.OS === 'web' ? undefined : e => setNativeHeight(Math.min(200, Math.max(LINE_H, e.nativeEvent.contentSize.height)))}
          onKeyPress={(e: any) => {
            if (Platform.OS === 'web' && e.nativeEvent.key === 'Enter' && !e.nativeEvent.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault?.()
              send()
            }
          }}
        />
        <View style={styles.bar}>
          <Press
            ref={plusRef}
            onPress={() => plusRef.current?.measureInWindow((x, y) => { setAnchor({ x, y }); setMenu(true) })}
            hitSlop={6}
            style={styles.plus}
            accessibilityLabel="Attach"
          >
            <PlusIcon size={18} color={colors.textDim} />
          </Press>
          {running && !hasText ? (
            <Press onPress={onStop} hitSlop={6} style={[styles.send, styles.sendOn]} accessibilityLabel="Stop">
              <StopIcon size={16} color={colors.bg} />
            </Press>
          ) : (
            <Press onPress={send} disabled={!canSend} hitSlop={6} style={[styles.send, canSend ? styles.sendOn : styles.sendOff]} accessibilityLabel="Send">
              <ArrowUpIcon size={16} stroke={2} color={canSend ? colors.bg : colors.textFaint} />
            </Press>
          )}
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    maxWidth: measure + spacing.xl * 2,
    alignSelf: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
  },
  pill: {
    backgroundColor: colors.composer,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 28,
    paddingHorizontal: spacing.xl - 4,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  input: {
    ...typography.body,
    lineHeight: LINE_H,
    color: colors.textBright,
    paddingVertical: 0,
    minHeight: LINE_H,
    maxHeight: 200,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: BTN + 4, marginTop: spacing.xs },
  plus: { width: BTN, height: BTN, alignItems: 'center', justifyContent: 'center', marginLeft: -spacing.sm },
  send: { width: BTN, height: BTN, borderRadius: BTN / 2, alignItems: 'center', justifyContent: 'center' },
  sendOn: { backgroundColor: colors.action },
  sendOff: { backgroundColor: colors.bgOverlay },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingBottom: spacing.md },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.bgOverlay,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    maxWidth: '100%',
  },
  chipName: { ...typography.small, color: colors.text, flexShrink: 1 },
  chipMeta: { ...typography.small, fontSize: 12, color: colors.textFaint },
  chipX: { color: colors.textDim, fontSize: 16, lineHeight: 18 },
  notice: { ...typography.small, color: colors.warn, paddingBottom: spacing.sm },
  drop: {
    position: 'absolute',
    left: spacing.xl,
    right: spacing.xl,
    bottom: spacing.xl,
    top: -140,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
    borderRadius: radii.xl,
    opacity: 0.96,
    zIndex: 5,
  },
  dropText: { ...typography.body, color: colors.textBright },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.25)' },
  menu: {
    position: 'absolute',
    backgroundColor: colors.composer,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.lg,
    paddingVertical: spacing.xs,
    minWidth: 160,
  },
  menuRow: { paddingHorizontal: spacing.lg + 2, paddingVertical: spacing.md },
  menuText: { ...typography.body, fontSize: 16, color: colors.text },
  suggest: { paddingBottom: spacing.sm, paddingHorizontal: spacing.lg },
  suggestRow: { flexDirection: 'row', gap: spacing.md, paddingVertical: 5 },
  suggestText: { ...typography.small, color: colors.textBright, fontFamily: Platform.OS === 'web' ? 'ui-monospace, Menlo, monospace' : undefined },
  suggestMeta: { ...typography.small, color: colors.textFaint, flex: 1 },
})
