import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import './styles/global.css'
import './styles/app.css'
import './styles/light.css'
import './styles/elevate.css'
import './styles/scenes.css'
import { applyStoredTheme } from './store/useThemeStore'

/* Light or dark, set before the first paint. */
applyStoredTheme()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
