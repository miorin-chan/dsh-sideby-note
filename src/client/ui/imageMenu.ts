import React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ContextMenus, ContextMenuTargetMap, MenuAction, MenuActionView } from '@deepseek-ai/dsh-client-ui-context-menu/client'

const target = 'dsh-sideby-note.image'
declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    [target]: ContextMenuTargetMap['image']
  }
}

export const ImageMenuContext = React.createContext<() => ContextMenus | undefined>(() => undefined)

export function registerImageMenu(ctx: Context) {
  let menus: ContextMenus | undefined
  ctx.inject?.(['contextMenus'], scope => scope.effect(() => {
    const service = scope.contextMenus
    const unregister = service.register({
      id: target, target, order: 0,
      async resolve(image, signal) {
        const original = service.resolve({ kind: 'image', value: image })
        // The registry disposes the outer menu just before invoking its selected action.
        // Let that action select the original callback in the same turn.
        signal.addEventListener('abort', () => queueMicrotask(original.dispose), { once: true })
        await original.ready
        if (signal.aborted) return []
        const actions = original.source.getSnapshot()
        const canSaveAs = actions.some(action => action.id === 'file-actions.image/saveAs' && !action.disabled)
        const forward = ({ children, ...action }: MenuActionView): MenuAction => children
          ? { ...action, children: children.map(forward) }
          : { ...action, run: () => original.select(action.id) }
        return actions.filter(action => !canSaveAs || action.id !== 'file-actions.image/download').map(forward)
      },
    })
    menus = service
    return () => {
      if (service.active.getSnapshot()?.kind === target) service.close()
      menus = undefined
      unregister()
    }
  }))
  return () => menus
}

export function isImageMenuClick(menus: ContextMenus | undefined, event: Event) {
  return menus?.active.getSnapshot()?.kind === target && event.target instanceof Element && event.target.closest('[role="menu"]') !== null
}

// React capture also reaches the gallery's portaled lightbox. Only claim the
// original image and its trigger, leaving remove, close and backdrop untouched.
export function useImageMenu(url: string | undefined, name: string): React.HTMLAttributes<HTMLDivElement> {
  const getMenus = React.useContext(ImageMenuContext)
  const open = (event: React.MouseEvent | React.KeyboardEvent) => {
    if (!url || event.defaultPrevented || !(event.target instanceof Element)) return
    const menus = getMenus()
    if (!menus?.registeredKinds.getSnapshot().includes('image')) return
    const button = event.target.closest('button')
    const image = event.target instanceof HTMLImageElement ? event.target : button?.querySelector('img')
    if (image?.src !== url) return
    const trigger = button ?? image
    const rect = trigger.getBoundingClientRect()
    const point = 'clientX' in event && (event.clientX || event.clientY)
      ? { x: event.clientX, y: event.clientY } : { x: rect.left, y: rect.bottom }
    event.preventDefault()
    event.stopPropagation()
    trigger.focus({ preventScroll: true })
    menus.open({ kind: target, value: { url, name } }, point)
  }
  return {
    onContextMenuCapture: open,
    onKeyDownCapture(event) {
      if (event.repeat || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) open(event)
    },
  }
}
