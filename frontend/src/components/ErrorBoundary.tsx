import { Component, type ReactNode } from 'react'
import './ErrorBoundary.css'

/*
  A screen that throws shows THIS, not a blank app.

  Without a boundary one render error anywhere unmounts the whole tree: the
  showroom goes white in front of a client with no way back but a reload, and
  the only explanation is in a console nobody at the counter can see. With it,
  the navigation and every overlay stay alive and the broken screen says so.

  It resets when the route changes (`resetKey`), so walking to another module
  is always a way out; "Try again" re-renders in place — which is also what
  clears it after a fix lands during development.
*/

interface Props {
  children: ReactNode
  /** Changing this clears a caught error — pass the route. */
  resetKey?: string
}

interface State { error: Error | null }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div className="errb" role="alert">
        <div className="errb__card">
          <span className="errb__kicker">Something went wrong</span>
          <h2>This screen could not open</h2>
          <p>The rest of Tile Theory is still working. Try again, or go back to the showroom.</p>
          <div className="errb__acts">
            <button onClick={() => this.setState({ error: null })}>Try again</button>
            <button
              className="errb__ghost"
              onClick={() => { window.location.hash = '#/'; this.setState({ error: null }) }}
            >
              Back to the showroom
            </button>
          </div>
          {/* The message helps whoever is fixing it; a client never sees it. */}
          {import.meta.env.DEV && <pre className="errb__detail">{error.message}</pre>}
        </div>
      </div>
    )
  }
}
