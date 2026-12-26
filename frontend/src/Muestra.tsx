import { useState, type FormEvent } from 'react'
import { BarraAjustes } from './componentes/BarraAjustes'
import { BarraInferior } from './componentes/BarraInferior'
import { CampoTexto } from './componentes/CampoTexto'
import { Estado } from './componentes/Estado'
import { TarjetaEstudiante } from './componentes/TarjetaEstudiante'

// Datos ficticios.
const ESTUDIANTES = [
  { alias: 'Sol', curso: '2.º EGB', estado: 'estable', detalle: 'Hoy terminó sus tres actividades.' },
  { alias: 'Río', curso: '3.º EGB', estado: 'atencion', detalle: 'Pidió dos pausas esta mañana.' },
  { alias: 'Luna', curso: '1.º EGB', estado: 'alerta', detalle: 'Necesita apoyo de un adulto ahora.' },
] as const

type Errores = { correo?: string; clave?: string }

export function Muestra() {
  const [errores, setErrores] = useState<Errores>({ correo: 'Este correo no está completo.' })
  const [aviso, setAviso] = useState('')

  function revisar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const { correo, clave } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    const nuevos: Errores = {
      correo: /^\S+@\S+\.\S+$/.test(correo) ? undefined : 'Este correo no está completo.',
      clave: clave.length >= 12 ? undefined : 'Escribe al menos 12 caracteres.',
    }
    setErrores(nuevos)
    const primero = nuevos.correo ? 'correo' : nuevos.clave && 'clave'
    if (primero) e.currentTarget.querySelector<HTMLInputElement>(`[name=${primero}]`)?.focus()
    setAviso(primero ? '' : 'Los dos campos están bien.')
  }

  return (
    <>
      <BarraAjustes />
      <main className="muestra" id="inicio">
        <h1>Muestra visual</h1>
        <p>Los datos son ficticios. Los botones solo muestran un aviso.</p>
        <p role="status">{aviso}</p>

        <section>
          <h2>Login: campo de texto</h2>
          <form noValidate onSubmit={revisar}>
            <CampoTexto etiqueta="Correo" name="correo" type="email" autoComplete="off" defaultValue="sol.ejemplo" error={errores.correo} />
            <CampoTexto etiqueta="Clave" name="clave" type="password" autoComplete="off" ayuda="Mínimo 12 caracteres." error={errores.clave} />
            <button className="boton">Revisar campos</button>
          </form>
        </section>

        <section>
          <h2>DECE y Docente: estados</h2>
          <div className="estados"><Estado tipo="estable" /><Estado tipo="atencion" /><Estado tipo="alerta" /></div>
        </section>

        <section id="tarjetas">
          <h2>DECE y Docente: tarjetas</h2>
          <ul>
            {ESTUDIANTES.map((e) => (
              <li key={e.alias}>
                <TarjetaEstudiante {...e} accion="Ver pasaporte" onAccion={() => setAviso(`Elegiste a ${e.alias}.`)} />
              </li>
            ))}
          </ul>
        </section>
      </main>
      <BarraInferior
        enlaces={[
          { texto: 'Inicio', href: '#inicio', icono: 'casa', actual: true },
          { texto: 'Tarjetas', href: '#tarjetas', icono: 'personas' },
        ]}
        onCrisis={() => setAviso('Elegiste Ayuda en crisis.')}
      />
    </>
  )
}
