import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createServer } from 'vite'

// Node ejecuta este archivo en su propio proceso. Vite carga el TSX real sin abrir un puerto.
const ventana = new Window({ url: 'http://localhost/' })
Object.assign(globalThis, {
  window: ventana, document: ventana.document, history: ventana.history, FormData: ventana.FormData,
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

async function abrir(t: TestContext, falla?: string) {
  const llamadas: string[] = []
  const perdida = Promise.withResolvers<Response>()
  let senalRegistro: AbortSignal | null = null
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    llamadas.push(init.method + ' ' + url)
    if (url === falla) return Response.json({ code: 'NO_AUTENTICADO' }, { status: 401 })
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
  assert.ok(Array.from(opciones).every(b => b.disabled))
  await pulsar('No')
  assert.equal(llamadas.filter(l => l === 'PUT ' + valoracion).length, 1)
  await pulsar('Terminar y registrar otro episodio')
  assert.match(document.body.textContent!, /Registrar en tres toques/)
})
