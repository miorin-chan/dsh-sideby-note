import { matchesMedia } from '@miorin/dsh-client-micro-ui/media'
import { PRIMITIVES } from './primitives'

/** Focus without calling up a phone's on-screen keyboard. Returns whether the focus moved. */
export const focusOnDesktop = (node: HTMLElement) => {
  if (PRIMITIVES.isMobileDevice?.()) return false
  if (typeof window.matchMedia === 'function' && !matchesMedia('(hover: hover) and (pointer: fine)', window)) return false
  node.focus({ preventScroll: true })
  return true
}
