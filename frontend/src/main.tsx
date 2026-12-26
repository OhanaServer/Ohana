import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/andika/latin-400.css'
import '@fontsource/andika/latin-700.css'
import './estilos/tokens.css'
import './estilos/portada.css'
import { Portada } from './Portada'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Portada />
  </StrictMode>,
)
