import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import '@fontsource/andika/latin-400.css'
import '@fontsource/andika/latin-700.css'
import './estilos/tokens.css'
import './estilos/portada.css'
import './estilos/componentes.css'
import './estilos/entrada.css'
import './estilos/crisis.css'
import './estilos/docente.css'
import { App } from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
