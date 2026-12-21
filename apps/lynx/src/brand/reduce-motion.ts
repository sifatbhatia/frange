import { useGlobalProps, useInitData } from '@lynx-js/react'

/**
 * Reduce Motion travels from the native shell: global props once the host pushes updates
 * (iOS observes the accessibility setting live), init data as the always-present fallback.
 */
export function useReduceMotion(): boolean {
  const init = useInitData() as { reduceMotion?: boolean }
  const props = useGlobalProps() as { reduceMotion?: boolean } | undefined
  return Boolean(props?.reduceMotion ?? init.reduceMotion)
}
