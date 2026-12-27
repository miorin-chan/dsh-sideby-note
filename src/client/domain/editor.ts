/** The composer that the page shows for a session. */

export const SESSION_MARKER = '[data-conversation-session]'

/** The composer is checking or sending its draft, and takes no edits. */
export function frozen(phase: string | null | undefined): boolean {
  return phase === 'adjudicating' || phase === 'submitting' || phase === 'sending'
}

/** The one visible, editable composer of a session. */
export function findEditor(sessionId: string, requireSessionMarker: boolean): HTMLElement | undefined {
  if (!sessionId) return undefined
  const checkMarker = requireSessionMarker || document.querySelector(SESSION_MARKER) !== null
  const inSession = (editor: HTMLElement) => !checkMarker
    || editor.closest(SESSION_MARKER)?.getAttribute('data-conversation-session') === sessionId
  const available = (editor: HTMLElement) => {
    if (editor.closest('[hidden], [inert], [aria-hidden="true"], [data-composer-composing]')
      || editor.matches('[aria-disabled="true"], [aria-readonly="true"]') || frozen(editor.getAttribute('data-phase'))) return false
    const editable = editor instanceof HTMLTextAreaElement
      ? !editor.disabled && !editor.readOnly
      : editor.getAttribute('contenteditable') === 'true'
    if (!editable) return false
    const { width, height } = editor.getBoundingClientRect()
    return width > 0 && height > 0 && editor.ownerDocument.defaultView?.getComputedStyle(editor).visibility === 'visible'
  }
  const editors = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(inSession)
  const marked = editors('[data-composer-input]')
  const candidates = (marked.length ? marked : editors('[contenteditable="true"][role="textbox"], textarea[role="textbox"]'))
    .filter(available)
  return candidates.length === 1 ? candidates[0] : undefined
}

export function hasVisibleSessionEditor(sessionId: string): boolean {
  return Boolean(findEditor(sessionId, true))
}
