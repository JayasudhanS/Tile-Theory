import { useToastStore } from '../store/useToastStore'
import './Toasts.css'

/* Bottom-centre, out of the way of the content, auto-dismissing. */
export function Toasts() {
  const toasts = useToastStore((s) => s.toasts)
  const dismiss = useToastStore((s) => s.dismiss)

  if (toasts.length === 0) return null
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div className="toast" key={t.id}>
          <span className="toast__msg">{t.message}</span>
          {t.action && (
            <button
              className="toast__action"
              onClick={() => { t.action!.run(); dismiss(t.id) }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
