import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createServer } from 'vite'

// Node ejecuta este archivo en su propio proceso. Vite carga el TSX real sin abrir un puerto.
const ventana = new Window({ url: 'http://localhost/' })
Object.assign(globalThis, {
  window: ventana, document: ventana.document, history: ventana.history, FormData: ventana.FormData, HTMLElement: ventana.HTMLElement,
  requestAnimationFrame: ventana.requestAnimationFrame.bind(ventana),
  cancelAnimationFrame: ventana.cancelAnimationFrame.bind(ventana),
  IS_REACT_ACT_ENVIRONMENT: true,
})
after(() => ventana.happyDOM.close())
const { createRoot } = await import('react-dom/client')
const vite = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
})
const { App } = await vite.ssrLoadModule('/src/App.tsx').finally(() => vite.close())

const estudiante = { id: 'p5', alias: 'Nico', cursoId: 'c1', cursoNombre: 'Inicial 2' }
const registro = { episodioId: 'e1', tecnica: 'CIRCULO', video: '/api/v1/videos/circulo.mp4', guia: 'Guía de ejemplo' }
const catalogo = '/api/v1/catalogo'
const lista = '/api/v1/docentes/me/estudiantes'
const crisis = '/api/v1/crisis'
const valoracion = '/api/v1/ninos/p5/crisis/e1/valoracion'

async function pulsar(texto: string) {
  const boton = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.startsWith(texto))
  assert.ok(boton, 'Falta el botón ' + texto)
  await act(async () => boton.click())
}

/** Respuestas a medida por ruta. Reciben el número de llamada, desde 1. */
type AMedida = Record<string, (n: number) => Response | Promise<Response>>

async function abrir(t: TestContext, falla?: string, aMedida: AMedida = {}) {
  const llamadas: string[] = []
  const perdida = Promise.withResolvers<Response>()
  let senalRegistro: AbortSignal | null = null
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    llamadas.push(init.method + ' ' + url)
    if (url === falla) return Response.json({ code: 'NO_AUTENTICADO' }, { status: 401 })
    if (aMedida[url]) return aMedida[url](llamadas.filter(l => l === init.method + ' ' + url).length)
    switch (url) {
      case '/api/v1/auth/institucional':
        return Response.json({ id: 'a1', rol: 'DOCENTE', token: 'ficticio', vence: new Date(Date.now() + 60000).toISOString() })
      case '/api/v1/auth/logout': return new Response(null, { status: 204 })
      case catalogo: return Response.json({ recursos: [] })
      case lista: return Response.json({ estudiantes: [estudiante] })
      case crisis:
        senalRegistro = init.signal ?? null
        return falla === 'red' ? perdida.promise : Response.json(registro, { status: 201 })
      case valoracion: return Response.json({ episodio: { efectividad: 'SI' } })
      default: throw new Error('Petición inesperada ' + url)
    }
  })
  const router = createMemoryRouter([{ path: '*', Component: App }], { initialEntries: ['/login'] })
  const contenedor = document.body.appendChild(document.createElement('div'))
  const raiz = createRoot(contenedor)
  t.after(async () => {
    await act(async () => raiz.unmount())
    router.dispose()
    contenedor.remove()
  })
  await act(async () => raiz.render(createElement(RouterProvider, { router })))
  document.querySelector<HTMLInputElement>('[name=correo]')!.value = 'docente@example.test'
  document.querySelector<HTMLInputElement>('[name=clave]')!.value = 'clave-ficticia-123'
  await pulsar('Entrar')
  assert.equal(router.state.location.pathname, '/docente')
  const ir = async (ruta: string) => act(async () => router.navigate(ruta))
  await ir('/crisis')
  return { llamadas, perdida, ir, router, senalRegistro: () => senalRegistro }
}

async function registrar() {
  for (const opcion of ['Nico', 'Mucho ruido', 'Lloró', 'Hicimos una pausa']) await pulsar(opcion)
}

test('tras salir de Crisis y cerrar sesión con 204, una respuesta perdida no genera otro POST', async t => {
  const { llamadas, perdida, ir, senalRegistro } = await abrir(t, 'red')
  await registrar()
  await ir('/docente')
  assert.equal(senalRegistro()?.aborted, false)
  await pulsar('Cerrar sesión')
  assert.ok(llamadas.includes('POST /api/v1/auth/logout'))
  assert.equal(senalRegistro()?.aborted, true)
  await act(async () => {
    perdida.reject(new TypeError('Respuesta perdida'))
    await new Promise(resolve => setTimeout(resolve, 500))
  })
  assert.equal(llamadas.filter(l => l === 'POST ' + crisis).length, 1)
})

for (const ruta of [catalogo, lista, crisis, valoracion]) {
  test('401 en ' + ruta + ' retira los datos docentes y conserva la ayuda pública', async t => {
    const { llamadas, ir, router } = await abrir(t, ruta)
    if (ruta === crisis || ruta === valoracion) await registrar()
    if (ruta === valoracion) await pulsar('Sí')
    assert.ok(llamadas.some(l => l.endsWith(' ' + ruta)))
    assert.equal(router.state.location.pathname, '/crisis')
    assert.doesNotMatch(document.body.textContent!, /Nico|Inicial 2|Volver a mi espacio|Registrar en tres toques|¿Ayudó\?/)
    assert.match(document.body.textContent!, /Mostrar video al niño/)
    assert.equal(document.querySelector('a[href="/docente"]'), null)
    await ir('/docente')
    assert.equal(router.state.location.pathname, '/login')
  })
}

test('una valoración confirmada bloquea las tres opciones y permite otro episodio', async t => {
  const { llamadas } = await abrir(t)
  await registrar()
  assert.match(document.body.textContent!, /El registro quedó guardado/)
  await pulsar('Sí')
  assert.match(document.body.textContent!, /El episodio está cerrado/)
  const opciones = document.querySelectorAll<HTMLButtonElement>('.toques fieldset button')
  assert.equal(opciones.length, 3)
  assert.ok(Array.from(opciones).every(b => b.getAttribute('aria-disabled') === 'true'))
  await pulsar('No')
  assert.equal(llamadas.filter(l => l === 'PUT ' + valoracion).length, 1)
  await pulsar('Terminar y registrar otro episodio')
  assert.match(document.body.textContent!, /Registrar en tres toques/)
})

// OH-26: estados accesibles
const buscar = (texto: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent?.startsWith(texto))
const estado = () => document.querySelector('.toques [role=status]')
const alerta = () => document.querySelector('.toques [role=alert]')
const denegado = () => Response.json({ code: 'ACCESO_DENEGADO' }, { status: 403 })
const caido = () => Response.json({ code: 'ERROR_INTERNO' }, { status: 500 })
const cuantas = (llamadas: string[], l: string) => llamadas.filter(x => x === l).length

test('OH-26: la carga y la lista vacía se anuncian en la misma región, sin mover el foco', async t => {
  const espera = Promise.withResolvers<Response>()
  await abrir(t, undefined, { [lista]: () => espera.promise })
  const region = estado()
  assert.match(region!.textContent!, /Cargando tus estudiantes/)
  const foco = document.activeElement
  await act(async () => espera.resolve(Response.json({ estudiantes: [] })))
  assert.equal(estado(), region)
  assert.match(region!.textContent!, /Todavía no tienes estudiantes asignados/)
  assert.equal(document.activeElement, foco)
})

test('OH-26: si la lista falla, Reintentar conserva el foco y pide una sola vez', async t => {
  const segunda = Promise.withResolvers<Response>()
  const { llamadas } = await abrir(t, undefined, { [lista]: n => n === 1 ? caido() : segunda.promise })
  assert.match(alerta()!.textContent!, /No pudimos cargar tus estudiantes/)
  assert.ok(buscar('Mostrar video al niño'))
  const boton = buscar('Reintentar')!
  boton.focus()
  await act(async () => { boton.click(); boton.click() })
  await act(async () => boton.click())
  assert.equal(cuantas(llamadas, 'GET ' + lista), 2)
  assert.equal(document.activeElement, boton)
  assert.match(estado()!.textContent!, /Cargando/)
  await act(async () => segunda.resolve(Response.json({ estudiantes: [estudiante] })))
  assert.ok(buscar('Nico'))
  // Reintentar ya no existe: el foco pasa al título de la sección y no al inicio de la página.
  assert.equal(document.activeElement?.id, 'toques-titulo')
})

test('OH-26: sin permiso se dice que no se guardó, no se ofrece reintentar y la ayuda sigue', async t => {
  const { llamadas } = await abrir(t, undefined, { [crisis]: denegado })
  await registrar()
  assert.match(alerta()!.textContent!, /El registro no se guardó/)
  assert.equal(buscar('Reintentar'), undefined)
  assert.ok(buscar('Mostrar video al niño'))
  assert.equal(cuantas(llamadas, 'POST ' + crisis), 1)
  await pulsar('Empezar de nuevo')
  assert.ok(buscar('Mucho ruido'))
  assert.equal(alerta()!.textContent, '')
})

test('OH-26: con la red caída se dice que no está confirmado; Reintentar emite una sola solicitud', async t => {
  const ultima = Promise.withResolvers<Response>()
  const { llamadas } = await abrir(t, undefined, {
    // El cliente hace tres intentos por su cuenta antes de avisar.
    [crisis]: n => n <= 3 ? Promise.reject(new TypeError('Sin red')) : ultima.promise,
  })
  await registrar()
  assert.match(estado()!.textContent!, /Guardando el registro/)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1400)) })
  assert.match(alerta()!.textContent!, /No hay conexión.*No pudimos confirmar si el registro se guardó/)
  const boton = buscar('Reintentar')!
  boton.focus()
  await act(async () => { boton.click(); boton.click() })
  await act(async () => boton.click())
  assert.equal(cuantas(llamadas, 'POST ' + crisis), 4)
  // El error guarda su espacio, oculto, para que el botón no cambie de lugar.
  assert.ok(alerta()!.querySelector('.toques-en-espera'))
  assert.equal(document.activeElement, boton)
  // Mientras se guarda no se puede cambiar de respuesta.
  await pulsar('Cambio de actividad')
  assert.equal(buscar('Mucho ruido')!.getAttribute('aria-pressed'), 'true')
  await act(async () => ultima.resolve(Response.json(registro, { status: 201 })))
  assert.match(estado()!.textContent!, /El registro quedó guardado/)
  assert.equal(document.activeElement?.id, 'toques-titulo')
})

test('OH-26: al cambiar de estudiante tras un error, no queda nada del anterior', async t => {
  await abrir(t, undefined, {
    [lista]: () => Response.json({ estudiantes: [estudiante, { ...estudiante, id: 'p6', alias: 'Luna' }] }),
    [crisis]: denegado,
  })
  await registrar()
  await pulsar('Luna')
  assert.equal(alerta()!.textContent, '')
  assert.equal(buscar('Mucho ruido')!.getAttribute('aria-pressed'), 'false')
  assert.equal(buscar('Luna')!.getAttribute('aria-pressed'), 'true')
})

test('OH-26: sin servidor se avisa y las guías locales siguen; si vence la sesión, también se dice', async t => {
  await abrir(t, crisis, { [catalogo]: caido })
  assert.match(document.querySelector('.ayuda [role=status]')!.textContent!, /siguen disponibles/)
  assert.ok(buscar('Mostrar video al niño'))
  await registrar()
  assert.match(document.body.textContent!, /Tu sesión terminó/)
  assert.ok(buscar('Mostrar video al niño'))
})

/** Pierde la respuesta de los primeros `perdidas` envíos; después el servidor rechaza el permiso. */
const perderYDenegar = (perdidas: number) => (n: number) => n <= perdidas ? Promise.reject(new TypeError('Respuesta perdida')) : denegado()
const esperar = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })

test('OH-26: si se pierde una respuesta y el reintento automático recibe 403, no se afirma que no se guardó', async t => {
  const { llamadas } = await abrir(t, undefined, { [crisis]: perderYDenegar(1) })
  await registrar()
  await esperar(600)
  assert.equal(cuantas(llamadas, 'POST ' + crisis), 2)
  assert.match(alerta()!.textContent!, /No pudimos confirmar si el registro se guardó\. Ya no tienes permiso para continuar/)
  assert.doesNotMatch(alerta()!.textContent!, /no se guardó/)
  assert.equal(buscar('Reintentar'), undefined)
  assert.ok(buscar('Mostrar video al niño'))
})

test('OH-26: si el 403 llega al reintentar a mano, el guardado sigue incierto; otro episodio empieza limpio', async t => {
  const { llamadas } = await abrir(t, undefined, { [crisis]: perderYDenegar(3) })
  await registrar()
  await esperar(1400)
  await pulsar('Reintentar')
  assert.equal(cuantas(llamadas, 'POST ' + crisis), 4)
  assert.match(alerta()!.textContent!, /No pudimos confirmar si el registro se guardó\. Ya no tienes permiso para continuar/)
  assert.equal(buscar('Reintentar'), undefined)

  // En un episodio nuevo, un 403 directo sí significa que no se guardó.
  await pulsar('Empezar de nuevo')
  for (const opcion of ['Mucho ruido', 'Lloró', 'Hicimos una pausa']) await pulsar(opcion)
  assert.match(alerta()!.textContent!, /El registro no se guardó/)
})

test('OH-26: si la sesión vence con el video abierto, al salir el foco pasa al aviso', async t => {
  const pendiente = Promise.withResolvers<Response>()
  await abrir(t, undefined, { [valoracion]: () => pendiente.promise })
  await registrar()
  await pulsar('Sí')
  const abrirVideo = buscar('Mostrar este video')!
  abrirVideo.focus()
  await act(async () => abrirVideo.click())
  buscar('Salir')!.focus()
  await act(async () => pendiente.resolve(Response.json({ code: 'NO_AUTENTICADO' }, { status: 401 })))
  assert.equal(abrirVideo.isConnected, false)
  await pulsar('Salir')
  assert.match(document.activeElement!.textContent!, /^\s*Tu sesión terminó/)
})
