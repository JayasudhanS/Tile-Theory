import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import './ReasonPrompt.css'

/*
  "WHY?" — asked before any change or removal.

  The server refuses an edit or a delete without a reason, and every admin
  reads it later in Activity. So the screens ask the same way, in one place:

    const reason = await askReason({ verb: 'delete', what: 'Salina White' })
    if (!reason) return            // cancelled
    await withReason(reason, () => …)

  Quick answers cover the usual cases in one tap on an iPad; anything else is
  typed. The confirm button names the action, so "Delete" is never a surprise.
*/

export interface ReasonRequest {
  /** What is being done, as a verb: "delete", "edit", "hide", "remove the photo of"… */
  verb: string
  /** The thing it is being done to, by name. */
  what: string
  /** The confirm button's words; defaults to the verb, capitalised. */
  confirm?: string
  /** Dangerous actions get the red button. */
  danger?: boolean
  /** One line of consequence, shown under the question: "This cannot be undone." */
  detail?: string
  /** One-tap answers; sensible defaults are chosen from the verb. */
  quick?: string[]
}

interface ReasonState {
  request: ReasonRequest | null
  resolve: ((reason: string | null) => void) | null
  ask: (req: ReasonRequest) => Promise<string | null>
  answer: (reason: string | null) => void
}

const useReasonStore = create<ReasonState>((set, get) => ({
  request: null,
  resolve: null,
  ask: (request) => new Promise((resolve) => {
    /* A second question while one is open cancels the first. */
    get().resolve?.(null)
    set({ request, resolve })
  }),
  answer: (reason) => {
    get().resolve?.(reason)
    set({ request: null, resolve: null })
  },
}))

export const askReason = (req: ReasonRequest) => useReasonStore.getState().ask(req)

const QUICK: Record<string, string[]> = {
  delete: ['Discontinued', 'Added by mistake', 'Duplicate entry', 'No longer sold here'],
  hide: ['Out of stock for now', 'Discontinued', 'Being updated'],
  edit: ['Price update', 'Corrected the details', 'New stock information', 'Updated photos'],
  remove: ['Wrong photo', 'Better photo coming', 'Poor quality'],
  replace: ['Better photo', 'Wrong photo', 'Updated file'],
  decline: ['Not showroom staff', 'Duplicate request', 'Unknown person'],
}

const quickFor = (verb: string) => {
  const v = verb.toLowerCase()
  const key = Object.keys(QUICK).find((k) => v.startsWith(k)) ?? (v.includes('delet') ? 'delete' : 'edit')
  return QUICK[key] ?? QUICK.edit!
}

export function ReasonPrompt() {
  const { request, answer } = useReasonStore()
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!request) return
    setText('')
    const t = setTimeout(() => input.current?.focus(), 60)
    /* Captured and stopped, so Escape closes THIS and not the editor behind it. */
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      answer(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey, true) }
  }, [request, answer])

  if (!request) return null
  const ready = text.trim().length >= 3
  const confirm = request.confirm ?? request.verb[0]!.toUpperCase() + request.verb.slice(1)

  return (
    <div className="rsn" role="dialog" aria-modal="true" aria-labelledby="rsn-title">
      <div className="rsn__scrim" onClick={() => answer(null)} />
      <form className="rsn__card" onSubmit={(e) => { e.preventDefault(); if (ready) answer(text.trim()) }}>
        <span className="rsn__kicker">Before you {request.verb.toLowerCase()}</span>
        <h2 id="rsn-title">Why {request.verb.toLowerCase()} <b>{request.what}</b>?</h2>
        {request.detail && <p className="rsn__detail">{request.detail}</p>}
        <p className="rsn__note">Every admin sees this reason in Activity, with your name.</p>

        <div className="rsn__quick">
          {(request.quick ?? quickFor(request.verb)).map((q) => (
            <button type="button" key={q} className={text === q ? 'is-on' : ''} onClick={() => setText(q)}>{q}</button>
          ))}
        </div>

        <textarea
          ref={input}
          name="change-reason"
          autoComplete="off"
          rows={3}
          maxLength={600}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Or say it in your own words"
        />

        <div className="rsn__acts">
          <button type="button" className="rsn__ghost" onClick={() => answer(null)}>Cancel</button>
          <button type="submit" className={request.danger ? 'rsn__danger' : 'rsn__primary'} disabled={!ready}>
            {confirm}
          </button>
        </div>
      </form>
    </div>
  )
}
