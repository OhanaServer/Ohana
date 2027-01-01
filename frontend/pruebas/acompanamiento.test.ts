// OH-42: chat pedagógico y observaciones de aula. Se corren con: npm test
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createServer } from 'vite'
import { readFileSync } from 'node:fs'
import { aPcm16, SEGUNDOS_VOZ } from '../src/docente/pcm.ts'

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

const DOCENTE = 'a1'
const NICO = { id: 'p5', alias: 'Nico', cursoId: 'c1', cursoNombre: 'Inicial 2' }
const LUNA = { ...NICO, id: 'p6', alias: 'Luna' }
const nota = (id: string, texto: string, autorId = DOCENTE) => ({ id, ninoId: 'p5', autorId, texto, fecha: '2026-12-30T15:00:00.000Z' })
const API = '/api/v1/ninos/p5/'
const fallo = (status: number) => () => Response.json({ code: 'X' }, { status })
const sinRed = () => Promise.reject(new TypeError('Sin red'))
type Llamada = { que: string; init: RequestInit }
type AMedida = Record<string, (n: number, init: RequestInit) => Response | Promise<Response>>

async function abrir(t: TestContext, aMedida: AMedida = {}) {
  const llamadas: Llamada[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const que = init.method + ' ' + url
    llamadas.push({ que, init })
    if (aMedida[que]) return aMedida[que](llamadas.filter(l => l.que === que).length, init)
    if (url.endsWith('/auth/institucional')) {
      return Response.json({ id: DOCENTE, rol: 'DOCENTE', token: 'ficticio', vence: new Date(Date.now() + 60000).toISOString() })
    }
    if (url.endsWith('/docentes/me/estudiantes')) return Response.json({ estudiantes: [NICO, LUNA] })
    if (url.endsWith('/pautas')) return Response.json({ pautas: [{ materia: null, pauta: 'Avisar antes de cambiar' }] })
    if (que.startsWith('GET ') && url.endsWith('/observaciones')) return Response.json({ observaciones: [] })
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
  const ir = async (id: string) => act(async () => router.navigate('/docente/estudiantes/' + id))
  await ir('p5')
  return { llamadas, ir, router, cuantas: (que: string) => llamadas.filter(l => l.que === que).length }
}

const boton = (texto: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent?.startsWith(texto))
async function pulsar(texto: string) {
  const b = boton(texto)
  assert.ok(b, 'Falta el botón ' + texto)
  await act(async () => b.click())
}
const campo = (nombre: string) => document.querySelector<HTMLTextAreaElement>(`textarea[name=${nombre}]`)!
async function escribir(nombre: string, texto: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(campo(nombre)), 'value')!.set!.call(campo(nombre), texto)
    campo(nombre).dispatchEvent(new ventana.Event('input', { bubbles: true }) as never)
  })
}
const pagina = () => document.body.textContent!

test('el chat muestra la sugerencia como sugerencia y no registra nada', async t => {
  const { cuantas, llamadas } = await abrir(t, {
    ['POST ' + API + 'chat']: () => Response.json({ student_id: 'p5', respuesta: 'Haz una pausa.', requiereValidacionHumana: true }),
  })
  await escribir('consulta', '  ¿Qué hago si llora?  ')
  await pulsar('Preguntar')
  assert.match(pagina(), /Tú: ¿Qué hago si llora\?Sugerencia: Haz una pausa\./)
  assert.equal(campo('consulta').value, '')
  assert.equal(llamadas.find(l => l.que.endsWith('/chat'))!.init.body, JSON.stringify({ consulta: '¿Qué hago si llora?' }))
  assert.equal(cuantas('POST ' + API + 'observaciones'), 0)
})

test('al cambiar de estudiante se descarta la respuesta tardía y no queda nada del anterior', async t => {
  const tarde = Promise.withResolvers<Response>()
  const { ir, llamadas } = await abrir(t, { ['POST ' + API + 'chat']: () => tarde.promise })
  await escribir('consulta', 'Pregunta de Nico')
  await escribir('observacion', 'Borrador de Nico')
  await pulsar('Preguntar')
  await ir('p6')
  assert.equal(llamadas.find(l => l.que.endsWith('/chat'))!.init.signal!.aborted, true)
  await act(async () => tarde.resolve(Response.json({ student_id: 'p5', respuesta: 'Respuesta de Nico', requiereValidacionHumana: true })))
  assert.match(pagina(), /Pautas de Luna/)
  assert.doesNotMatch(pagina(), /Nico/)
  assert.equal(campo('consulta').value + campo('observacion').value, '')
})

test('una respuesta con el identificador de otro estudiante no se muestra', async t => {
  await abrir(t, { ['POST ' + API + 'chat']: () => Response.json({ student_id: 'p6', respuesta: 'De otra ficha', requiereValidacionHumana: true }) })
  await escribir('consulta', 'Hola')
  await pulsar('Preguntar')
  assert.doesNotMatch(pagina(), /De otra ficha/)
  assert.match(pagina(), /El chat no está disponible/)
})

test('con el chat caído se conservan la pregunta, las pautas y las observaciones por texto', async t => {
  const { cuantas } = await abrir(t, {
    ['POST ' + API + 'chat']: fallo(503),
    ['POST ' + API + 'observaciones']: () => Response.json(nota('o1', 'Volvió a la actividad'), { status: 201 }),
  })
  await escribir('consulta', '¿Qué hago?')
  await pulsar('Preguntar')
  assert.match(pagina(), /El chat no está disponible ahora/)
  assert.match(pagina(), /Avisar antes de cambiar/)
  assert.equal(campo('consulta').value, '¿Qué hago?')
  await escribir('observacion', 'Volvió a la actividad')
  await pulsar('Confirmar y guardar')
  assert.match(pagina(), /La observación de Nico quedó guardada/)
  assert.equal(cuantas('POST ' + API + 'observaciones'), 1)
})

test('si el servidor niega el acceso, se retiran todos los datos del estudiante', async t => {
  await abrir(t, { ['POST ' + API + 'chat']: fallo(403) })
  await escribir('consulta', '¿Qué hago?')
  campo('consulta').focus()
  await pulsar('Preguntar')
  assert.match(pagina(), /No tienes acceso a la ficha/)
  assert.doesNotMatch(pagina(), /Nico|Avisar antes/)
  assert.equal(document.querySelector('textarea'), null)
  assert.equal(document.activeElement?.tagName, 'H1')
})

test('pulsar dos veces guarda una sola observación, con su fecha', async t => {
  const espera = Promise.withResolvers<Response>()
  const { cuantas } = await abrir(t, { ['POST ' + API + 'observaciones']: () => espera.promise })
  await escribir('observacion', 'Pidió una pausa')
  const b = boton('Confirmar y guardar')!
  await act(async () => { b.click(); b.click() })
  await act(async () => b.click())
  assert.equal(cuantas('POST ' + API + 'observaciones'), 1)
  assert.equal(campo('observacion').readOnly, true)
  await act(async () => espera.resolve(Response.json(nota('o1', 'Pidió una pausa'), { status: 201 })))
  assert.equal(document.querySelectorAll('.observaciones li').length, 1)
  assert.ok(document.querySelector('.observaciones time[datetime="2026-12-30T15:00:00.000Z"]'))
  assert.equal(campo('observacion').value, '')
  assert.equal(campo('observacion').readOnly, false)
})

test('si se pierde la respuesta pero sí se guardó, se reconoce y no se envía otra vez', async t => {
  const { cuantas } = await abrir(t, {
    ['GET ' + API + 'observaciones']: n => Response.json({ observaciones: n === 1 ? [nota('o0', 'Pidió una pausa')] : [nota('o1', 'Pidió una pausa'), nota('o0', 'Pidió una pausa')] }),
    ['POST ' + API + 'observaciones']: sinRed,
  })
  await escribir('observacion', 'Pidió una pausa')
  await pulsar('Confirmar y guardar')
  assert.match(pagina(), /quedó guardada/)
  assert.equal(cuantas('POST ' + API + 'observaciones'), 1)
  assert.equal(document.querySelectorAll('.observaciones li').length, 2)
})

test('si la escritura termina después de comprobar, no se reenvía y queda una sola', async t => {
  const guardadas = [nota('o0', 'Igual')]
  const { cuantas } = await abrir(t, {
    // Una observación igual de antes o de otra persona no cuenta como la enviada.
    ['GET ' + API + 'observaciones']: n => Response.json({ observaciones: n === 2 ? [nota('o9', 'Igual', 'otra'), ...guardadas] : [...guardadas] }),
    ['POST ' + API + 'observaciones']: sinRed,
  })
  await escribir('observacion', 'Igual')
  await pulsar('Confirmar y guardar')
  assert.match(pagina(), /todavía no aparece, pero podría llegar/)
  assert.doesNotMatch(pagina(), /no se guardó/)
  assert.equal(boton('Confirmar y guardar'), undefined)
  assert.equal(campo('observacion').readOnly, true)
  guardadas.unshift(nota('o1', 'Igual')) // la primera escritura llega tarde
  await pulsar('Comprobar si se guardó')
  assert.match(pagina(), /quedó guardada/)
  assert.equal(cuantas('POST ' + API + 'observaciones'), 1)
  assert.equal(boton('Guardar otra vez'), undefined)
})

test('guardar otra vez comprueba primero: si ya llegó, no envía otra', async t => {
  const guardadas: ReturnType<typeof nota>[] = []
  const { cuantas } = await abrir(t, {
    ['GET ' + API + 'observaciones']: () => Response.json({ observaciones: [...guardadas] }),
    ['POST ' + API + 'observaciones']: sinRed,
  })
  await escribir('observacion', 'Pidió ayuda')
  await pulsar('Confirmar y guardar')
  guardadas.push(nota('o1', 'Pidió ayuda'))
  await pulsar('Guardar otra vez')
  assert.match(pagina(), /quedó guardada/)
  assert.equal(cuantas('POST ' + API + 'observaciones'), 1)
})

test('si nunca llegó, el docente puede guardarla otra vez después del aviso', async t => {
  const { cuantas } = await abrir(t, {
    ['POST ' + API + 'observaciones']: n => n === 1 ? fallo(500)() : Response.json(nota('o1', 'Pidió ayuda'), { status: 201 }),
  })
  await escribir('observacion', 'Pidió ayuda')
  await pulsar('Confirmar y guardar')
  assert.match(pagina(), /podría quedar repetida/)
  const b = boton('Guardar otra vez')!
  await act(async () => { b.click(); b.click() })
  assert.equal(cuantas('POST ' + API + 'observaciones'), 2)
  assert.match(pagina(), /quedó guardada/)
})

test('un rechazo del segundo envío no afirma que el primero no se guardó', async t => {
  await abrir(t, { ['POST ' + API + 'observaciones']: n => n === 1 ? sinRed() : fallo(403)() })
  await escribir('observacion', 'Pidió ayuda')
  await pulsar('Confirmar y guardar')
  await pulsar('Guardar otra vez')
  assert.match(pagina(), /No pudimos confirmar si la observación se guardó\. Ya no tienes acceso/)
})

test('sin conexión no se envía, así que se dice que no se guardó', async t => {
  const { cuantas } = await abrir(t)
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  t.after(() => Reflect.deleteProperty(navigator, 'onLine'))
  await escribir('observacion', 'Pidió ayuda')
  await pulsar('Confirmar y guardar')
  assert.match(pagina(), /La observación no se guardó\. No hay conexión/)
  assert.equal(cuantas('POST ' + API + 'observaciones'), 0)
  assert.equal(campo('observacion').readOnly, false)
  assert.equal(campo('observacion').value, 'Pidió ayuda')
})

const ajena = { ...nota('x1', 'Contenido ajeno'), ninoId: 'p6' }
test('observaciones de otro estudiante no se muestran, ni al leer ni al guardar', async t => {
  await abrir(t, {
    ['GET ' + API + 'observaciones']: n => Response.json({ observaciones: n === 2 ? [] : [nota('o0', 'Propia'), ajena] }),
    ['POST ' + API + 'observaciones']: () => Response.json(ajena, { status: 201 }),
  })
  assert.match(pagina(), /No pudimos cargar las observaciones anteriores/)
  assert.doesNotMatch(pagina(), /ajeno/)
  await escribir('observacion', 'Mi nota')
  await pulsar('Confirmar y guardar')
  assert.doesNotMatch(pagina(), /ajeno|quedó guardada/)
  assert.match(pagina(), /No pudimos confirmar/)
})

test('una lectura inicial tardía no reemplaza lo recién guardado', async t => {
  const inicial = Promise.withResolvers<Response>()
  await abrir(t, {
    ['GET ' + API + 'observaciones']: n => n === 1 ? inicial.promise : Response.json({ observaciones: [] }),
    ['POST ' + API + 'observaciones']: () => Response.json(nota('o1', 'Recién guardada'), { status: 201 }),
  })
  await escribir('observacion', 'Recién guardada')
  await pulsar('Confirmar y guardar')
  await act(async () => inicial.resolve(Response.json({ observaciones: [] })))
  assert.equal(document.querySelectorAll('.observaciones li').length, 1)
})

test('lo que se escribe mientras llega la respuesta del chat se conserva', async t => {
  const espera = Promise.withResolvers<Response>()
  await abrir(t, { ['POST ' + API + 'chat']: () => espera.promise })
  await escribir('consulta', 'Primera')
  await pulsar('Preguntar')
  await escribir('consulta', 'Segunda')
  await act(async () => espera.resolve(Response.json({ student_id: 'p5', respuesta: 'Haz una pausa.', requiereValidacionHumana: true })))
  assert.match(pagina(), /Haz una pausa/)
  assert.equal(campo('consulta').value, 'Segunda')
})

test('sin poder confirmar, el botón solo comprueba: nunca reenvía a ciegas', async t => {
  const { cuantas } = await abrir(t, {
    ['GET ' + API + 'observaciones']: n => n === 2 ? sinRed() : Response.json({ observaciones: n === 1 ? [] : [nota('o1', 'Pidió ayuda')] }),
    ['POST ' + API + 'observaciones']: sinRed,
  })
  await escribir('observacion', 'Pidió ayuda')
  await pulsar('Confirmar y guardar')
  assert.match(pagina(), /No pudimos confirmar si la observación se guardó/)
  assert.equal(campo('observacion').readOnly, true)
  await pulsar('Comprobar si se guardó')
  assert.match(pagina(), /quedó guardada/)
  assert.equal(cuantas('POST ' + API + 'observaciones'), 1)
})

test('si se pierde la respuesta y luego se retira el permiso, no se afirma que no se guardó', async t => {
  await abrir(t, {
    ['GET ' + API + 'observaciones']: n => n === 1 ? Response.json({ observaciones: [] }) : fallo(403)(),
    ['POST ' + API + 'observaciones']: sinRed,
  })
  await escribir('observacion', 'Pidió ayuda')
  await pulsar('Confirmar y guardar')
  assert.match(pagina(), /No pudimos confirmar si la observación se guardó\. Ya no tienes acceso/)
  assert.doesNotMatch(pagina(), /Nico/)
})

test('un texto demasiado largo no se envía', async t => {
  const { cuantas } = await abrir(t)
  await escribir('consulta', 'a'.repeat(501))
  await pulsar('Preguntar')
  assert.match(pagina(), /501 de 500 letras\. Acorta el texto/)
  assert.equal(cuantas('POST ' + API + 'chat'), 0)
})

// --- Dictado ---
type Pista = { stop: () => void; onended: null | (() => void); detenida: boolean }

function microfono(t: TestContext, permiso: () => Promise<void> = async () => {}, preparar: () => Promise<void> = async () => {}) {
  const pista: Pista = { onended: null, detenida: false, stop() { this.detenida = true } }
  const orden: string[] = []
  const nodos: { port: { onmessage: null | ((e: { data: Float32Array }) => void) } }[] = []
  class Contexto {
    state = 'running'; sampleRate = 48000; audioWorklet = { addModule: async () => { orden.push('procesador'); await preparar() } }
    createMediaStreamSource() { return { connect() {} } }
    async close() { this.state = 'closed' }
  }
  class Nodo { port = { onmessage: null }; constructor() { nodos.push(this) } disconnect() {} }
  Object.assign(globalThis, { AudioContext: Contexto, AudioWorkletNode: Nodo })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => { orden.push('microfono'); await permiso(); return { getTracks: () => [pista], getAudioTracks: () => [pista] } },
  } })
  t.after(() => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
    Reflect.deleteProperty(globalThis, 'AudioContext')
    Reflect.deleteProperty(globalThis, 'AudioWorkletNode')
  })
  return { pista, orden, hablar: (n = 4800) => nodos.at(-1)!.port.onmessage!({ data: new Float32Array(n).fill(0.5) }) }
}
const dictarEn = async (nombre: string) => act(async () => campo(nombre).closest('.campo')!.querySelector('button')!.click())
const VOZ = 'POST ' + API + 'voz?modo=libre'
const dictado = (texto: string) => Response.json({ student_id: 'p5', texto, editable: true, registrado: false })

test('el dictado llega al campo para corregirlo, suelta el micrófono y no registra nada', async t => {
  const { pista, hablar } = microfono(t)
  let bytes = 0
  const { cuantas, llamadas } = await abrir(t, { [VOZ]: (_n, init) => { bytes = (init.body as ArrayBuffer).byteLength; return dictado('volvió a la actividad') } })
  await escribir('observacion', 'Pidió una pausa y')
  const b = campo('observacion').closest('.campo')!.querySelector('button')!
  b.focus()
  await dictarEn('observacion')
  assert.match(pagina(), /Escuchando/)
  hablar()
  await pulsar('Terminar dictado')
  assert.equal(pista.detenida, true)
  assert.equal(bytes, 3200) // 0,1 s a 48 kHz pasan a 1600 muestras de 2 bytes
  const { init } = llamadas.find(l => l.que === VOZ)!
  assert.equal(new Headers(init.headers).get('Content-Type'), 'audio/pcm')
  assert.ok(new Uint8Array(init.body as ArrayBuffer).every(x => x === 0), 'El audio se borra de la memoria')
  assert.equal(campo('observacion').value, 'Pidió una pausa y volvió a la actividad')
  assert.equal(campo('consulta').value, '')
  assert.match(pagina(), /Revisa y corrige el texto/)
  assert.equal(document.activeElement, b)
  assert.equal(cuantas('POST ' + API + 'observaciones'), 0)
})

for (const [estado, aviso] of [[422, /No se entendió/], [503, /El dictado no está disponible/]] as const) {
  test(`dictado con ${estado}: se avisa y se puede escribir`, async t => {
    const { hablar } = microfono(t)
    await abrir(t, { [VOZ]: fallo(estado) })
    await dictarEn('consulta')
    hablar()
    await pulsar('Terminar dictado')
    assert.match(pagina(), aviso)
    await escribir('consulta', 'Escrito a mano')
    assert.equal(campo('consulta').value, 'Escrito a mano')
    assert.ok(boton('Dictar'))
  })
}

test('el micrófono se abre solo cuando el procesador está listo, y se suelta a los 8 segundos', async t => {
  const listo = Promise.withResolvers<void>()
  const { pista, orden, hablar } = microfono(t, undefined, () => listo.promise)
  const { cuantas } = await abrir(t, { [VOZ]: () => dictado('texto') })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const real = ventana.setTimeout
  ventana.setTimeout = setTimeout as never
  t.after(() => { ventana.setTimeout = real })
  await dictarEn('consulta')
  t.mock.timers.tick(60_000) // una preparación lenta no abre el micrófono
  assert.deepEqual(orden, ['procesador'])
  await act(async () => listo.resolve())
  assert.deepEqual(orden, ['procesador', 'microfono'])
  hablar()
  t.mock.timers.tick(7_999)
  assert.equal(pista.detenida, false)
  await act(async () => t.mock.timers.tick(1))
  assert.equal(pista.detenida, true)
  assert.equal(cuantas(VOZ), 1)
})

type Puerto = { onmessage: null | ((e: { data: unknown }) => void); postMessage: (data: unknown) => void }
type Procesador = { port: Puerto; process: (entradas: Float32Array[][]) => boolean }
const CAPTURA = readFileSync(new URL('../public/captura-pcm.js', import.meta.url), 'utf8')

/** Ejecuta el archivo real captura-pcm.js como lo hace el navegador, con `tasa` como frecuencia del contexto. */
function procesadorReal(tasa: number, opciones: unknown, port: Puerto): Procesador {
  let Clase!: new (o: unknown) => Procesador
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', CAPTURA)(
    class { port = port }, (_nombre: string, c: typeof Clase) => { Clase = c }, tasa)
  return new Clase(opciones)
}
/** Habla `segundos` en bloques de 128 muestras numeradas. Devuelve lo que respondió el último bloque. */
function hablarReal(p: Procesador, tasa: number, segundos: number) {
  let sigue = true
  for (let n = 0; n < tasa * segundos; n += 128) sigue = p.process([[Float32Array.from({ length: 128 }, (_, i) => n + i)]])
  return sigue
}

for (const tasa of [44100, 48000]) {
  test(`captura-pcm.js: a ${tasa} Hz entrega 8 segundos exactos, avisa una vez y se calla`, () => {
    const mensajes: unknown[] = []
    const p = procesadorReal(tasa, { processorOptions: { segundos: SEGUNDOS_VOZ } }, { onmessage: null, postMessage: (m) => mensajes.push(m) })
    assert.equal(p.process([[]]), true) // sin sonido todavía: no gasta el límite
    assert.equal(hablarReal(p, tasa, 7.9), true)
    assert.ok(mensajes.every((m) => m instanceof Float32Array))
    assert.equal(hablarReal(p, tasa, 2), false)
    const trozos = mensajes.filter((m) => m instanceof Float32Array)
    assert.equal(trozos.reduce((n, t) => n + t.length, 0), tasa * 8)
    assert.ok(trozos.every((t) => t.length > 0))
    assert.deepEqual(mensajes.filter((m) => !(m instanceof Float32Array)), ['fin'])
    assert.equal(mensajes.at(-1), 'fin')
  })
}

/** Micrófono falso con el procesador real. Las pruebas controlan el temporizador de la página. */
async function dictarReal(t: TestContext) {
  const { pista } = microfono(t)
  let procesador!: Procesador
  const nodos: { port: Puerto }[] = []
  Object.assign(globalThis, { AudioWorkletNode: class {
    port: Puerto = { onmessage: null, postMessage() {} }
    constructor(contexto: { sampleRate: number }, _nombre: string, opciones: unknown) {
      nodos.push(this)
      procesador = procesadorReal(contexto.sampleRate, opciones, { onmessage: null, postMessage: (data) => this.port.onmessage?.({ data }) })
    }
    disconnect() {}
  } })
  const tamanos: number[] = []
  const { cuantas } = await abrir(t, { [VOZ]: (_n, init) => { tamanos.push((init.body as ArrayBuffer).byteLength); return dictado('texto') } })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const real = ventana.setTimeout
  ventana.setTimeout = setTimeout as never
  t.after(() => { ventana.setTimeout = real })
  await dictarEn('consulta')
  return { pista, tamanos, enviados: () => cuantas(VOZ), puerto: nodos[0].port, hablar: (segundos: number) => act(async () => { hablarReal(procesador, 48000, segundos) }) }
}

test('dictado: con la página ocupada y el temporizador retrasado, se corta a los 8 segundos y se envía una vez', async t => {
  const { pista, tamanos, enviados, puerto, hablar } = await dictarReal(t)
  const alLlegar = puerto.onmessage!
  await hablar(7.9)
  assert.equal(pista.detenida, false)
  await hablar(4) // pasan casi 12 segundos y el temporizador todavía no se ejecuta
  assert.equal(pista.detenida, true)
  assert.deepEqual(tamanos, [8 * 16000 * 2])
  // Después llega el temporizador, y el aviso se repite: no se envía otra vez.
  await act(async () => t.mock.timers.tick(60_000))
  await act(async () => alLlegar({ data: 'fin' }))
  assert.equal(enviados(), 1)
  assert.equal(campo('consulta').value, 'texto')
})

test('dictado: si el temporizador llega primero, el aviso posterior no envía otra vez', async t => {
  const { pista, tamanos, enviados, puerto, hablar } = await dictarReal(t)
  const alLlegar = puerto.onmessage!
  await hablar(7)
  await act(async () => t.mock.timers.tick(8000))
  assert.equal(pista.detenida, true)
  await hablar(3)
  await act(async () => alLlegar({ data: 'fin' }))
  assert.equal(enviados(), 1)
  assert.equal(tamanos.length, 1)
  assert.ok(Math.abs(tamanos[0] - 7 * 32000) < 200, String(tamanos[0]))
})

/** Demora la preparación y confirma antes de que se abra el micrófono. */
async function confirmarMientrasPrepara(t: TestContext, aMedida: AMedida) {
  const listo = Promise.withResolvers<void>()
  const { orden, pista } = microfono(t, undefined, () => listo.promise)
  const vista = await abrir(t, { [VOZ]: () => dictado('Pidió una pausa'), ...aMedida })
  await escribir('observacion', 'Lectura en el aula')
  await dictarEn('observacion')
  assert.match(pagina(), /Esperando el permiso/)
  await pulsar('Confirmar y guardar')
  await act(async () => listo.resolve())
  return { ...vista, orden, pista }
}
const enviados = (llamadas: Llamada[]) => llamadas.filter(l => l.que === 'POST ' + API + 'observaciones').map(l => JSON.parse(String(l.init.body)).texto)

test('confirmar mientras se prepara el micrófono cancela el dictado, y el reintento envía el texto confirmado', async t => {
  const { orden, llamadas, cuantas } = await confirmarMientrasPrepara(t, {
    ['POST ' + API + 'observaciones']: n => n === 1 ? sinRed() : Response.json(nota('o1', 'Lectura en el aula'), { status: 201 }),
  })
  assert.deepEqual(orden, ['procesador']) // el micrófono no llega a abrirse
  assert.equal(campo('observacion').value, 'Lectura en el aula')
  assert.equal(boton('Dictar')!.getAttribute('aria-disabled'), 'false') // el otro campo se puede dictar
  await pulsar('Guardar otra vez')
  assert.deepEqual(enviados(llamadas), ['Lectura en el aula', 'Lectura en el aula'])
  assert.equal(cuantas(VOZ), 0)
})

test('confirmar mientras se prepara el micrófono no deja un dictado pendiente junto al aviso de guardada', async t => {
  await confirmarMientrasPrepara(t, { ['POST ' + API + 'observaciones']: () => Response.json(nota('o1', 'Lectura en el aula'), { status: 201 }) })
  assert.match(pagina(), /quedó guardada/)
  assert.doesNotMatch(pagina(), /Escuchando|Revisa y corrige|Esperando el permiso/)
  assert.equal(campo('observacion').value, '')
})

test('si se confirma mientras el navegador pide permiso, el micrófono se suelta al concederlo', async t => {
  const permiso = Promise.withResolvers<void>()
  const { pista } = microfono(t, () => permiso.promise)
  await abrir(t, { ['POST ' + API + 'observaciones']: () => Response.json(nota('o1', 'Nota'), { status: 201 }) })
  await escribir('observacion', 'Nota')
  await dictarEn('observacion')
  await pulsar('Confirmar y guardar')
  await act(async () => permiso.resolve())
  assert.equal(pista.detenida, true)
  assert.doesNotMatch(pagina(), /Escuchando/)
})

test('mientras se escucha o se pasa a texto no se puede confirmar ni preguntar', async t => {
  const { hablar } = microfono(t)
  const espera = Promise.withResolvers<Response>()
  const { cuantas } = await abrir(t, { [VOZ]: n => n === 1 ? espera.promise : dictado('algo') })
  await escribir('observacion', 'Nota')
  await dictarEn('observacion')
  await pulsar('Confirmar y guardar')
  hablar()
  await pulsar('Terminar dictado')
  assert.equal(boton('Confirmar y guardar')!.getAttribute('aria-disabled'), 'true')
  await pulsar('Confirmar y guardar')
  assert.equal(cuantas('POST ' + API + 'observaciones'), 0)
  await act(async () => espera.resolve(dictado('dictada')))
  assert.equal(campo('observacion').value, 'Nota dictada')
  assert.equal(boton('Confirmar y guardar')!.getAttribute('aria-disabled'), 'false')
  await escribir('consulta', 'Pregunta')
  await dictarEn('consulta')
  await pulsar('Preguntar')
  assert.equal(cuantas('POST ' + API + 'chat'), 0)
})

test('preguntar mientras se prepara el micrófono cancela el dictado', async t => {
  const listo = Promise.withResolvers<void>()
  const { orden } = microfono(t, undefined, () => listo.promise)
  await abrir(t, { ['POST ' + API + 'chat']: () => Response.json({ student_id: 'p5', respuesta: 'Haz una pausa.', requiereValidacionHumana: true }) })
  await escribir('consulta', 'Pregunta')
  await dictarEn('consulta')
  await pulsar('Preguntar')
  await act(async () => listo.resolve())
  assert.deepEqual(orden, ['procesador'])
  assert.equal(campo('consulta').value, '')
})

test('un dictado nuevo retira el aviso de la observación anterior', async t => {
  const { hablar } = microfono(t)
  await abrir(t, { [VOZ]: () => dictado('Otra nota'), ['POST ' + API + 'observaciones']: () => Response.json(nota('o1', 'Nota'), { status: 201 }) })
  await escribir('observacion', 'Nota')
  await pulsar('Confirmar y guardar')
  assert.match(pagina(), /quedó guardada/)
  await dictarEn('observacion')
  hablar()
  await pulsar('Terminar dictado')
  assert.match(pagina(), /Revisa y corrige/)
  assert.doesNotMatch(pagina(), /quedó guardada/)
})

test('los dos botones de dictado tienen nombres distintos', async t => {
  await abrir(t)
  const nombres = Array.from(document.querySelectorAll('.dictar')).map(b => b.getAttribute('aria-label'))
  assert.deepEqual(nombres, ['Dictar: Tu pregunta', 'Dictar: Observación sobre Nico'])
})

test('sin permiso del micrófono se avisa y no se envía nada', async t => {
  microfono(t, async () => { throw new DOMException('no', 'NotAllowedError') })
  const { cuantas } = await abrir(t)
  await dictarEn('consulta')
  assert.match(pagina(), /No se dio permiso al micrófono/)
  assert.equal(cuantas(VOZ), 0)
})

test('al cambiar de estudiante mientras se dicta, se suelta el micrófono y no se envía el audio', async t => {
  const { pista, hablar } = microfono(t)
  const { ir, cuantas } = await abrir(t)
  await dictarEn('observacion')
  hablar()
  await ir('p6')
  assert.equal(pista.detenida, true)
  assert.equal(cuantas(VOZ), 0)
})

test('si se cambia de estudiante mientras se pide permiso, el micrófono se suelta al llegar', async t => {
  const permiso = Promise.withResolvers<void>()
  const { pista } = microfono(t, () => permiso.promise)
  const { ir } = await abrir(t)
  await dictarEn('observacion')
  await ir('p6')
  await act(async () => permiso.resolve())
  assert.equal(pista.detenida, true)
})

test('un texto dictado para un estudiante no aparece en otro', async t => {
  const { hablar } = microfono(t)
  const tarde = Promise.withResolvers<Response>()
  const { ir } = await abrir(t, { [VOZ]: () => tarde.promise })
  await dictarEn('observacion')
  hablar()
  await pulsar('Terminar dictado')
  await ir('p6')
  await act(async () => tarde.resolve(dictado('Texto de Nico')))
  assert.equal(campo('observacion').value, '')
})

test('el audio se convierte a PCM de 16 bits little-endian y nunca pasa de 8 segundos', () => {
  const v = new DataView(aPcm16([Float32Array.of(1, 1, 1, -1, -1, -1)], 48000))
  assert.deepEqual([v.byteLength, v.getInt16(0, true), v.getInt16(2, true)], [4, 32767, -32767])
  assert.equal(aPcm16([new Float32Array(44100 * 9)], 44100).byteLength, 256000)
  assert.equal(aPcm16([new Float32Array(8000)], 8000).byteLength, 32000)
  assert.equal(aPcm16([], 48000).byteLength, 0)
})
