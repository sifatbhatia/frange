/**
 * Native fallback: `frange-media:` blocks need DOM blob URLs, so on phones the
 * tag stays a plain (dead) link — the native clients are superseded.
 */
import { Text } from 'react-native'
import { colors } from '../lib/theme'
import type { MediaRef } from '../lib/media'

export function MediaBlock({ name }: { media: MediaRef; name: string }) {
  return <Text style={{ color: colors.link, textDecorationLine: 'underline' }}>{name}</Text>
}
