// OH-18: crisis por voz y cierre del episodio. Se corren con: npm test
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createServer } from 'vite'
import { TOQUES } from '../src/crisis/catalogo.ts'

const ventana = new Window({ url: 'http://localhost/' })
Object.assign(globalThis, {
  window: ventana, document: ventana.document, history: ventana.history, FormData: ventana.FormData, HTMLElement: ventana.HTMLElement,
  requestAnimationFrame: ventana.requestAnimationFrame.bind(ventana),
  cancelAnimationFrame: ventana.cancelAnimationFrame.bind(ventana),
  IS_REACT_ACT_ENVIRONMENT: true,
})
ventana.setTimeout = setTimeout as never
after(() => ventana.happyDOM.close())
const { createRoot } = await import('react-dom/client')
const vite = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
})
const { App } = await vite.ssrLoadModule('/src/App.tsx').finally(() => vite.close())

const NICO = { id: 'p5', alias: 'Nico', cursoId: 'c1', cursoNombre: 'Inicial 2' }
const VOZ = 'POST /api/v1/ninos/p5/voz'
const CRISIS = 'POST /api/v1/crisis'
const CIERRE = 'PUT /api/v1/ninos/p5/crisis/e1/cierre'
const ABC = { antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' }
const reconocido = (student_id = 'p5') => Response.json({ student_id, abc: ABC, requiereValidacionHumana: true, registrado: false })
const fallo = (status: number) => () => Response.json({ code: 'X' }, { status })
const sinRed = () => Promise.reject(new TypeError('Sin red'))
type AMedida = Record<string, (n: number) => Response | Promise<Response>>

async function abrir(t: TestContext, aMedida: AMedida = {}) {
  const llamadas: { que: string; init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const que = init.method + ' ' + url
    llamadas.push({ que, init })
    if (aMedida[que]) return aMedida[que](llamadas.filter(l => l.que === que).length)
    if (url.endsWith('/auth/institucional')) {
      return Response.json({ id: 'a1', rol: 'DOCENTE', token: 'ficticio', vence: new Date(Date.now() + 60000).toISOString() })
    }
    if (url.endsWith('/catalogo')) return Response.json({ recursos: [] })
    if (url.endsWith('/docentes/me/estudiantes')) return Response.json({ estudiantes: [NICO, { ...NICO, id: 'p6', alias: 'Luna' }] })
    if (que === VOZ) return reconocido()
    if (que === CRISIS) return Response.json({ episodioId: 'e1', tecnica: 'CIRCULO', video: '/api/v1/videos/circulo.mp4', guia: 'Guía' }, { status: 201 })
    if (que === CIERRE) return Response.json({ episodio: {} })
    throw new Error('Petición inesperada ' + que)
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
  await act(async () => router.navigate('/crisis'))
  await pulsar('Nico')
  return { router, cuerpos: (que: string) => llamadas.filter(l => l.que === que).map(l => typeof l.init.body === 'string' ? JSON.parse(l.init.body) : l.init.body) }
}

const boton = (texto: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent?.startsWith(texto))
async function pulsar(texto: string) {
  const b = boton(texto)
  assert.ok(b, 'Falta el botón ' + texto)
  await act(async () => b.click())
}
const pagina = () => document.body.textContent!
const marcadas = () => Array.from(document.querySelectorAll('.toque[aria-pressed=true]')).map(b => b.firstChild!.textContent)
const TRES = ['Mucho ruido', 'Lloró', 'Hicimos una pausa']
const tocar = async () => { for (const o of TRES) await pulsar(o) }

type Pista = { stop: () => void; onended: null | (() => void); detenida: boolean }

function microfono(t: TestContext, permiso: () => Promise<void> = async () => {}) {
  const pista: Pista = { onended: null, detenida: false, stop() { this.detenida = true } }
  const nodos: { port: { onmessage: null | ((e: { data: Float32Array }) => void) } }[] = []
  class Contexto {
    state = 'running'; sampleRate = 48000; audioWorklet = { addModule: async () => {} }
    createMediaStreamSource() { return { connect() {} } }
    async close() { this.state = 'closed' }
  }
  class Nodo { port = { onmessage: null }; constructor() { nodos.push(this) } disconnect() {} }
  Object.assign(globalThis, { AudioContext: Contexto, AudioWorkletNode: Nodo })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => { await permiso(); return { getTracks: () => [pista], getAudioTracks: () => [pista] } },
  } })
  t.after(() => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
    Reflect.deleteProperty(globalThis, 'AudioContext')
    Reflect.deleteProperty(globalThis, 'AudioWorkletNode')
  })
  return { pista, hablar: () => nodos.at(-1)!.port.onmessage!({ data: new Float32Array(4800).fill(0.5) }) }
}

async function hablarYTerminar(hablar: () => void) {
  await pulsar('Usar mi voz')
  hablar()
  await pulsar('Terminar de hablar')
}

test('la voz marca las tres respuestas, no mueve el foco y solo se guarda al confirmar', async t => {
  const { pista, hablar } = microfono(t)
  const { cuerpos } = await abrir(t)
  const b = boton('Usar mi voz')!
  b.focus()
  await pulsar('Usar mi voz')
  assert.match(pagina(), /Escuchando/)
  hablar()
  await pulsar('Terminar de hablar')
  assert.equal(pista.detenida, true)
  assert.ok(new Uint8Array(cuerpos(VOZ)[0]).every(x => x === 0), 'El audio se borra de la memoria')
  assert.deepEqual(marcadas(), ['Nico', ...TRES])
  assert.match(pagina(), /Esto entendimos/)
  assert.equal(document.activeElement, b)
  assert.equal(cuerpos(CRISIS).length, 0)
  await pulsar('Se alejó') // corregir no guarda
  assert.equal(cuerpos(CRISIS).length, 0)
  await pulsar('Confirmar y guardar')
  assert.deepEqual(cuerpos(CRISIS), [{ perfilId: 'p5', ...ABC, conducta: 'SE_ALEJA' }])
  assert.match(pagina(), /El registro quedó guardado/)
})

for (const [nombre, respuesta, aviso] of [
  ['no se entiende', fallo(422), /No se entendió/], ['la voz está caída', fallo(503), /La voz no está disponible/],
  ['se corta la red', sinRed, /La voz no está disponible/], ['responde por otro estudiante', () => reconocido('p6'), /La voz no está disponible/],
] as const) {
  test(`si ${nombre}, se vuelve a los tres toques y se guarda igual`, async t => {
    const { hablar } = microfono(t)
    const { cuerpos } = await abrir(t, { [VOZ]: respuesta })
    await hablarYTerminar(hablar)
    assert.match(pagina(), aviso)
    assert.deepEqual(marcadas(), ['Nico'])
    assert.ok(boton('Mostrar video al niño'))
    await tocar()
    assert.equal(cuerpos(CRISIS).length, 1)
  })
}

test('sin permiso del micrófono siguen los tres toques', async t => {
  microfono(t, async () => { throw new DOMException('no', 'NotAllowedError') })
  const { cuerpos } = await abrir(t)
  await pulsar('Usar mi voz')
  assert.match(pagina(), /No se dio permiso al micrófono/)
  await tocar()
  assert.equal(cuerpos(VOZ).length, 0)
  assert.equal(cuerpos(CRISIS).length, 1)
})

test('cancelar suelta el micrófono, no envía el audio y conserva el foco', async t => {
  const { pista, hablar } = microfono(t)
  const { cuerpos } = await abrir(t)
  await pulsar('Usar mi voz')
  hablar()
  const b = boton('Cancelar voz')!
  b.focus()
  await pulsar('Cancelar voz')
  assert.equal(pista.detenida, true)
  assert.equal(cuerpos(VOZ).length, 0)
  assert.equal(document.activeElement, b)
  assert.match(pagina(), /Voz cancelada/)
})

test('tocar una respuesta o abrir un video cancela la voz', async t => {
  const { pista, hablar } = microfono(t)
  const { cuerpos } = await abrir(t)
  await pulsar('Usar mi voz')
  hablar()
  await pulsar('Mucho ruido')
  assert.equal(pista.detenida, true)
  pista.detenida = false
  await pulsar('Usar mi voz')
  await pulsar('Mostrar video al niño')
  assert.equal(pista.detenida, true)
  assert.equal(cuerpos(VOZ).length, 0)
})

test('al cambiar de estudiante se descarta la voz pendiente', async t => {
  const { hablar } = microfono(t)
  const tarde = Promise.withResolvers<Response>()
  await abrir(t, { [VOZ]: () => tarde.promise })
  await hablarYTerminar(hablar)
  await pulsar('Luna')
  await act(async () => tarde.resolve(reconocido()))
  assert.deepEqual(marcadas(), ['Luna'])
  assert.equal(boton('Confirmar y guardar'), undefined)
})

test('sin permiso de la familia, la voz lo explica y no registra', async t => {
  const { hablar } = microfono(t)
  const { cuerpos } = await abrir(t, { [VOZ]: fallo(403) })
  await hablarYTerminar(hablar)
  assert.match(pagina(), /El registro no se guardó: la familia/)
  assert.equal(cuerpos(CRISIS).length, 0)
  await pulsar('Empezar de nuevo')
  assert.equal(boton('Usar mi voz')!.getAttribute('aria-disabled'), 'false')
})

test('se puede cerrar sin valorar, una sola vez', async t => {
  const { cuerpos } = await abrir(t)
  await tocar()
  const b = boton('Cerrar sin valorar')!
  await act(async () => { b.click(); b.click() })
  assert.deepEqual(cuerpos(CIERRE), [{ efectividad: null }])
  assert.match(pagina(), /El episodio está cerrado, sin valoración/)
  await pulsar('Sí')
  assert.equal(cuerpos(CIERRE).length, 1)
})

test('si se pierde el cierre, reintentar repite la misma valoración', async t => {
  const { cuerpos } = await abrir(t, { [CIERRE]: n => n === 1 ? sinRed() : Response.json({ episodio: {} }) })
  await tocar()
  await pulsar('En parte')
  assert.match(pagina(), /No pudimos confirmar el cierre\. El registro ya quedó guardado/)
  await pulsar('No')
  await pulsar('Reintentar')
  assert.deepEqual(cuerpos(CIERRE), [{ efectividad: 'PARCIAL' }, { efectividad: 'PARCIAL' }])
  assert.match(pagina(), /El episodio está cerrado/)
})

test('un cierre rechazado se explica y permite seguir con otro episodio', async t => {
  await abrir(t, { [CIERRE]: fallo(409) })
  await tocar()
  await pulsar('Sí')
  assert.match(pagina(), /ya estaba cerrado con otra valoración/)
  await pulsar('Registrar otro episodio')
  assert.match(pagina(), /Registrar en tres toques/)
})

test('las palabras que se muestran son las que reconoce el servidor', async () => {
  const { readFile } = await import('node:fs/promises')
  const vosk = await readFile(new URL('../../backend/src/repositories/vosk.ts', import.meta.url), 'utf8')
  for (const o of TOQUES.flatMap(q => [...q.opciones])) assert.ok(vosk.includes(`['${o.voz}', '${o.valor}']`), o.voz)
})
