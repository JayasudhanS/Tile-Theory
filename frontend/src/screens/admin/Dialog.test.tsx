import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { Dialog } from './AdminUsers'
import { LoadFailed } from './AdminPage'

afterEach(cleanup)

/* jsdom does no layout, so every element has a null offsetParent and the focus
   handling (which skips what is not on screen) would see nothing to focus.
   This says "everything is displayed", which is true of these fixtures. */
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) { return this.parentNode },
  })
})

const open = (onClose = vi.fn(), children: React.ReactNode = (
  <>
    <input name="first" />
    <input name="second" />
    <button>Save</button>
  </>
)) => {
  const view = render(<Dialog title="Edit thing" onClose={onClose}>{children}</Dialog>)
  return { ...view, onClose }
}
const tab = (shift = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', shiftKey: shift })

describe('the admin Dialog', () => {
  it('is a modal dialog with a name a screen reader can read', () => {
    open()
    const d = screen.getByRole('dialog', { name: 'Edit thing' })
    expect(d.getAttribute('aria-modal')).toBe('true')
  })

  it('moves focus into itself — to the first field you can type in', () => {
    open()
    expect(document.activeElement).toBe(document.querySelector('input[name=first]'))
  })

  it('focuses the dialog itself when it has no field, so Tab starts from inside', () => {
    open(vi.fn(), <p>Nothing to fill in</p>)
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
  })

  it('closes on Escape, once', () => {
    const { onClose } = open()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes when the dimmed page behind it is clicked', () => {
    const { onClose, container } = open()
    fireEvent.click(container.ownerDocument.querySelector('.adrw__scrim')!)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes from its close button', () => {
    const { onClose } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps Tab inside: forwards from the last control to the first, backwards the other way', () => {
    open()
    const first = screen.getByRole('button', { name: 'Close' })
    const last = screen.getByRole('button', { name: 'Save' })
    last.focus()
    tab()
    expect(document.activeElement).toBe(first)
    tab(true)
    expect(document.activeElement).toBe(last)
  })

  it('gives focus back to what opened it', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const { unmount } = open()
    expect(document.activeElement).not.toBe(opener)
    unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('does not steal focus back while someone types and the page re-renders', () => {
    const { rerender } = open()
    const second = document.querySelector('input[name=second]') as HTMLInputElement
    second.focus()
    /* A new onClose each render — exactly what an inline arrow function is. */
    rerender(<Dialog title="Edit thing" onClose={vi.fn()}><input name="first" /><input name="second" /><button>Save</button></Dialog>)
    expect(document.activeElement).toBe(document.querySelector('input[name=second]'))
  })

  it('stops listening for keys once it has closed', () => {
    const { onClose, unmount } = open()
    unmount()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('LoadFailed', () => {
  it('says what could not be loaded and why, as an alert', () => {
    render(<LoadFailed what="the users" error="Cannot reach the Tile Theory server." onRetry={() => {}} />)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('Could not load the users')
    expect(alert.textContent).toContain('Cannot reach the Tile Theory server.')
  })

  it('tries again when asked', () => {
    const onRetry = vi.fn()
    render(<LoadFailed what="the sessions" error="x" onRetry={onRetry} />)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
