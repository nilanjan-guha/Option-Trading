import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App, { AppErrorBoundary } from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppErrorBoundary label="Option Trading Dashboard">
      <App />
    </AppErrorBoundary>
  </StrictMode>,
)
