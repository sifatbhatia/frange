/**
 * `frange-media:` media block on web: fetch `GET /api/media/<id>` with the bearer
 * token into a blob URL (revoked on unmount), then `<img>` / `<audio controls>` /
 * a `name · size` chip with Open (new tab) and Save (download).
 */
import { createElement, useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { colors, radii, spacing, typography } from '../lib/theme'
import { usePairing } from '../lib/pairing-context'
import { formatBytes, loadMediaBlobUrl, type MediaRef } from '../lib/media'

export function MediaBlock({ media: ref }: { media: MediaRef; name: string }) {
  const { pairing } = usePairing()
  const [result, setResult] = useState<{ id: string; blob?: string; failed?: boolean }>({ id: '' })

  useEffect(() => {
    if (!ref || !pairing) return
    const id = ref.id
    let alive = true
    let owned: string | null = null
    loadMediaBlobUrl(pairing, ref)
      .then(u => { owned = u; if (alive) setResult({ id, blob: u }); else URL.revokeObjectURL(u) })
      .catch(() => { if (alive) setResult({ id, failed: true }) })
    return () => { alive = false; if (owned) URL.revokeObjectURL(owned) }
  }, [ref, pairing])

  if (!ref) return null
  const ready = result.id === ref.id
  if (ready && result.failed) return <Text style={styles.error}>Couldn&rsquo;t load {ref.name}</Text>
  const blob = ready ? result.blob : null
  if (!blob) return <Text style={styles.dim}>{ref.name}</Text>

  if (ref.isImage) {
    return createElement('img', {
      src: blob,
      alt: ref.name,
      style: {
        display: 'block',
        width: '100%',
        height: 'auto',
        maxHeight: 480,
        objectFit: 'contain',
        borderRadius: radii.lg,
        border: `1px solid ${colors.border}`,
        cursor: 'zoom-in',
      },
      onClick: () => window.open(blob, '_blank', 'noopener'),
    })
  }

  if (ref.isAudio) {
    return createElement('audio', {
      controls: true,
      src: blob,
      style: { display: 'block', width: '100%' },
    })
  }

  const save = () => {
    const a = document.createElement('a')
    a.href = blob
    a.download = ref.name
    document.body.appendChild(a)
    a.click()
    a.remove()
  }
  const size = formatBytes(ref.size)
  return (
    <View style={styles.chip}>
      <Text selectable style={styles.chipLabel}>{ref.name}{size ? ` · ${size}` : ''}</Text>
      <View style={styles.chipActions}>
        <Pressable onPress={() => window.open(blob, '_blank', 'noopener')} hitSlop={8}>
          <Text style={styles.chipAction}>Open</Text>
        </Pressable>
        <Pressable onPress={save} hitSlop={8}>
          <Text style={styles.chipAction}>Save</Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  error: { ...typography.small, color: colors.textFaint },
  dim: { ...typography.small, color: colors.textFaint },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.bgRaised,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  chipLabel: { ...typography.small, color: colors.textDim, flexShrink: 1 },
  chipActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  chipAction: { ...typography.small, color: colors.link },
})
