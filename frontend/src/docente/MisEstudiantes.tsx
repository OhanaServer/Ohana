import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { crearCliente, ErrorApi, MENSAJES, type EstudiantesAsignados, type PautasDeAula } from '../api/cliente'
import type { Sesion } from '../api/sesion'
import { Icono } from '../componentes/Icono'
import { MarcoEntrada } from '../componentes/MarcoEntrada'

type Estudiante = EstudiantesAsignados['estudiantes'][number]
type Props = { sesion: Sesion; salir: ReactNode }

const volverEspacio = <Link className="enlace" to="/docente"><Icono nombre="volver" />Volver a mi espacio</Link>

/**
 * Mis estudiantes (OH-17). Solo los de los cursos asignados al docente;
 * el servidor filtra por teacher_assignments e institución.
 */
export function MisEstudiantes({ sesion, salir }: Props) {
  const cliente = useMemo(() => crearCliente({ obtenerToken: () => sesion.token }), [sesion])
  const [lista, setLista] = useState<Estudiante[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const control = new AbortController()
    cliente.misEstudiantes(control.signal)
      .then((r) => setLista(r.estudiantes))
      .catch((e) => { if (e instanceof ErrorApi) setError(e.message) })
    return () => control.abort()
  }, [cliente])

  // Agrupados por curso, en el orden en que llegan.
  const cursos = useMemo(() => {
    const grupos = new Map<string, { nombre: string; estudiantes: Estudiante[] }>()
    for (const e of lista ?? []) {
      const g = grupos.get(e.cursoId) ?? { nombre: e.cursoNombre, estudiantes: [] }
      g.estudiantes.push(e)
      grupos.set(e.cursoId, g)
    }
    return [...grupos.entries()]
  }, [lista])

  return (
    <MarcoEntrada institucion accion={<>{volverEspacio}{salir}</>}>
      <h1 tabIndex={-1}>Mis estudiantes</h1>
      <p className="entrada-texto">Solo ves a los estudiantes de tus cursos. Elige uno para ver sus pautas de aula.</p>
      <div role="status">
        {!lista && !error && <p>Cargando…</p>}
        {error && <p className="login-error"><span>{error}</span></p>}
        {lista && lista.length === 0 && <p>Todavía no tienes estudiantes asignados. Pídelo al equipo de Inclusión.</p>}
      </div>
      {cursos.map(([cursoId, curso]) => (
        <section key={cursoId} className="curso" aria-labelledby={`curso-${cursoId}`}>
          <h2 id={`curso-${cursoId}`}>{curso.nombre}</h2>
          <ul className="estudiantes">
            {curso.estudiantes.map((e) => (
              <li key={e.id}>
                <Link className="estudiante" to={`/docente/estudiantes/${e.id}`}>
                  <span>{e.alias}</span>
                  <span className="estudiante-ver">Ver pautas<Icono nombre="flecha" /></span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </MarcoEntrada>
  )
}

/**
 * Ficha de pautas de aula (OH-17). Muestra solo pautas autorizadas:
 * nunca historia clínica, informes de diagnóstico ni clips.
 */
export function FichaPautas({ sesion, salir }: Props) {
  const { id = '' } = useParams()
  const cliente = useMemo(() => crearCliente({ obtenerToken: () => sesion.token }), [sesion])
  const leer = useMemo(() => cliente.canal(), [cliente])
  const [ficha, setFicha] = useState<{ id: string; alias: string; curso: string; pautas: PautasDeAula['pautas'] } | null>(null)
  const [error, setError] = useState<{ id: string; texto: string } | null>(null)

  useEffect(() => {
    let vigente = true
    // Si cambia el estudiante, lo anterior deja de mostrarse (se compara el id) y la respuesta vieja se descarta.
    void (async () => {
      try {
        const datos = await leer(async (senal) => {
          const [lista, pautas] = await Promise.all([cliente.misEstudiantes(senal), cliente.pautasDeAula(id, senal)])
          return { lista, pautas }
        })
        if (!datos || !vigente) return
        const e = datos.lista.estudiantes.find((x) => x.id === id)
        // Si la asignación fue revocada, no se muestran las pautas aunque el servidor respondiera.
        if (!e) { setError({ id, texto: 'Este estudiante ya no está en tus cursos.' }); return }
        setFicha({ id, alias: e.alias, curso: e.cursoNombre, pautas: datos.pautas.pautas })
      } catch (e) {
        if (!vigente) return
        const tipo = e instanceof ErrorApi ? e.tipo : 'servidor'
        setError({ id, texto: tipo === 'sin-permiso' || tipo === 'no-encontrado' ? 'No tienes acceso a la ficha de este estudiante.' : (e instanceof ErrorApi ? e.message : MENSAJES.servidor) })
      }
    })()
    return () => { vigente = false }
  }, [cliente, leer, id])

  const actual = ficha?.id === id ? ficha : null
  const volverLista = <Link className="enlace" to="/docente/estudiantes"><Icono nombre="volver" />Volver a mis estudiantes</Link>

  return (
    <MarcoEntrada institucion accion={<>{volverLista}{salir}</>}>
      <h1 tabIndex={-1}>{actual ? `Pautas de ${actual.alias}` : 'Pautas de aula'}</h1>
      {actual && <p className="entrada-texto">{actual.curso}</p>}
      <div role="status">
        {!actual && error?.id !== id && <p>Cargando…</p>}
        {error?.id === id && <p className="login-error"><span>{error.texto}</span></p>}
      </div>
      {actual && (
        actual.pautas.length === 0
          ? <p className="entrada-texto">Todavía no hay pautas aprobadas por el equipo de Inclusión para este estudiante.</p>
          : (
            <ul className="pautas">
              {actual.pautas.map((p, i) => (
                <li key={i} className="pauta">
                  <p className="pauta-materia">{p.materia ?? 'Todas las clases'}</p>
                  <p>{p.pauta}</p>
                </li>
              ))}
            </ul>
          )
      )}
      <p className="pautas-nota">Solo se muestran las pautas de aula aprobadas. Los informes y la historia del estudiante no se ven aquí.</p>
    </MarcoEntrada>
  )
}
