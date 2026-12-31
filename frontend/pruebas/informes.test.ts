// Informes externos (OH-41). Usa el modo de prueba: todos los datos son ficticios.
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createServer } from 'vite'

const ventana = new Window({ url: 'http://localhost/' })
Object.assign(globalThis, {
  window: ventana, document: ventana.document, history: ventana.history, FormData: ventana.FormData,
  requestAnimationFrame: ventana.requestAnimationFrame.bind(ventana),
  cancelAnimationFrame: ventana.cancelAnimationFrame.bind(ventana),
  IS_REACT_ACT_ENVIRONMENT: true,
})
Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
const { createRoot } = await import('react-dom/client')
// Vite sigue abierto durante las pruebas: el modo de prueba carga sus datos al usarlos.
const vite = await createServer({
  configFile: false, mode: 'prueba', logLevel: 'error',
  // En Node, la librería de PDF necesita la ruta real de su worker.
  plugins: [{
    name: 'worker-en-node', enforce: 'pre',
    load: (id) => id.endsWith('pdf.worker.min.mjs?url') ? `export default ${JSON.stringify(import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'))}` : null,
  }],
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
})
after(async () => {
  await vite.close()
  await ventana.happyDOM.close()
})
const { App } = await vite.ssrLoadModule('/src/App.tsx')

// happy-dom no dibuja: este lienzo acepta todas las órdenes y anota cuántas páginas pintaron algo.
let pintadas = 0
const matriz = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, invertSelf: () => matriz, multiplySelf: () => matriz }
const pincel = (canvas: unknown) => new Proxy({ canvas } as Record<string | symbol, unknown>, {
  get: (o, orden) => orden in o ? o[orden]
    : orden === 'getTransform' ? () => matriz
    : (...datos: unknown[]) => { if (orden === 'fill' && datos.length) pintadas++ },
})
ventana.HTMLCanvasElement.prototype.getContext = function (this: unknown) { return pincel(this) } as never

const SOL = '/inclusion/estudiantes/00000000-0000-4000-8000-000000000111/informe'
const texto = () => document.body.textContent!

/** Espera a que la pantalla cumpla algo. Falla si no ocurre en 5 segundos. */
async function esperar(que: string, listo: () => unknown) {
  for (let i = 0; i < 250; i++) {
    if (listo()) return
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  }
  assert.fail('No ocurrió: ' + que + '\n' + texto())
}

function boton(nombre: string) {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent?.startsWith(nombre))
  assert.ok(b, 'Falta el botón ' + nombre)
  return b
}
const pulsar = (nombre: string) => act(async () => boton(nombre).click())

async function entrar(t: TestContext, correo: string) {
  const router = createMemoryRouter([{ path: '*', Component: App }], { initialEntries: ['/login'] })
  const contenedor = document.body.appendChild(document.createElement('div'))
  const raiz = createRoot(contenedor)
  t.after(async () => {
    await act(async () => raiz.unmount())
    router.dispose()
    contenedor.remove()
  })
  await act(async () => raiz.render(createElement(RouterProvider, { router })))
  document.querySelector<HTMLInputElement>('[name=correo]')!.value = correo
  document.querySelector<HTMLInputElement>('[name=clave]')!.value = 'ejemplo-ficticio-123'
  await pulsar('Entrar')
  await esperar('iniciar sesión', () => router.state.location.pathname !== '/login')
  return { router, ir: (ruta: string) => act(async () => router.navigate(ruta)) }
}

/** Entra como Inclusión y abre el informe de Sol. */
async function abrirInforme(t: TestContext) {
  const sesion = await entrar(t, 'inclusion@example.test')
  await sesion.ir(SOL)
  await esperar('abrir el informe', () => texto().includes('Para qué se usa'))
  return sesion
}

test('desde el directorio se abre el informe del estudiante elegido, con su finalidad', async (t) => {
  const { router } = await entrar(t, 'inclusion@example.test')
  await esperar('ver el directorio', () => document.querySelector('[aria-label="Agregar informe de Sol"]'))
  await act(async () => document.querySelector<HTMLAnchorElement>('[aria-label="Agregar informe de Sol"]')!.click())
  assert.equal(router.state.location.pathname, SOL)
  await esperar('abrir el informe', () => texto().includes('Informe externo de Sol'))
  assert.match(texto(), /Inicial 2/)
  assert.match(texto(), /para preparar los apoyos de este estudiante/)
  assert.match(texto(), /Usa solo datos ficticios/)
  assert.equal(document.title, 'Informe externo · Ohana')
})

for (const [quien, id] of [['inventado', 'no-existe'], ['de Octavo EGB', '00000000-0000-4000-8000-000000000161']]) {
  test(`un estudiante ${quien} no abre el formulario`, async (t) => {
    const { ir } = await entrar(t, 'inclusion@example.test')
    await ir(`/inclusion/estudiantes/${id}/informe`)
    await esperar('ver el aviso', () => texto().includes('no está en tu directorio'))
    assert.doesNotMatch(texto(), /Para qué se usa/)
  })
}

test('otro rol vuelve a su espacio y sin sesión se pide entrar', async (t) => {
  const { router, ir } = await entrar(t, 'docente@example.test')
  await ir(SOL)
  assert.equal(router.state.location.pathname, '/docente')
  await pulsar('Cerrar sesión')
  await ir(SOL)
  assert.equal(router.state.location.pathname, '/login')
})

test('al cerrar sesión en el informe no queda nada del estudiante', async (t) => {
  const { router } = await abrirInforme(t)
  await pulsar('Cerrar sesión')
  assert.equal(router.state.location.pathname, '/login')
  assert.doesNotMatch(texto(), /Sol|Inicial 2/)
})

const MB = 1024 * 1024

/** Elige un archivo como lo haría la persona en el selector. */
async function elegirPdf(contenido: BlobPart[], nombre = 'informe.pdf') {
  const entrada = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(entrada, 'files', { value: [new File(contenido, nombre, { type: 'application/pdf' })], configurable: true })
  await act(async () => { entrada.dispatchEvent(new window.Event('change', { bubbles: true })) })
}
/** PDF ficticio con un cuadro por página. "extra" agrega entradas al documento. */
function crearPdf({ paginas = 1, extra = '', cola = '', anotaciones = '' } = {}): string {
  const objetos = [
    `<</Type/Catalog/Pages 2 0 R${extra}>>`,
    `<</Type/Pages/Count ${paginas}/Kids[${Array.from({ length: paginas }, () => '4 0 R').join(' ')}]>>`,
    '<</Length 17>>\nstream\n10 10 50 50 re f\n\nendstream',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]/Contents 3 0 R${anotaciones}>>`,
  ]
  let pdf = '%PDF-1.7\n'
  const lugares = objetos.map((o, i) => {
    const lugar = pdf.length
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`
    return `${String(lugar).padStart(10, '0')} 00000 n \n`
  })
  return `${pdf}xref\n0 5\n0000000000 65535 f \n${lugares.join('')}trailer\n<</Size 5/Root 1 0 R${cola}>>\nstartxref\n${pdf.length}\n%%EOF`
}

/** Elige un PDF válido y espera su vista previa. */
async function verPdf(contenido = crearPdf()) {
  await elegirPdf([contenido])
  await esperar('ver la vista previa', () => /Página 1 de/.test(texto()))
}
const revision = () => document.querySelector('.informe-revision')!.textContent!

for (const [caso, contenido, mensaje] of [
  ['otro archivo con nombre .pdf', ['<html>hola</html>'], 'no es un PDF'],
  ['un archivo vacío', [], 'está vacío'],
  ['un PDF de más de 5 MB', ['%PDF-1.7\n', new Uint8Array(5 * MB), '%%EOF'], 'pesa más de 5 MB'],
  ['un PDF que no empieza con su cabecera', ['basura\n', crearPdf()], 'no acepta el formato'],
  ['un PDF de una versión que no existe', [crearPdf().replace('1.7', '3.0')], 'no acepta el formato'],
  ['un PDF cortado', [crearPdf().replace('%%EOF', '')], 'le falta el final'],
  ['un PDF dañado', ['%PDF-1.7\nbasura\n%%EOF'], 'está dañado'],
  ['un PDF con clave', [crearPdf({ cola: `/ID[<00><00>]/Encrypt<</Filter/Standard/V 1/R 2/P -4/O<${'41'.repeat(32)}>/U<${'42'.repeat(32)}>>>` })], 'tiene clave'],
] as [string, BlobPart[], string][]) {
  test(`${caso} se rechaza con su motivo`, async (t) => {
    await abrirInforme(t)
    await elegirPdf(contenido)
    await esperar('ver el motivo', () => texto().includes(mensaje))
    assert.doesNotMatch(texto(), /Usar este PDF/)
    assert.match(revision(), /Todavía no hay nada/)
  })
}

test('un PDF elegido no cuenta hasta usarlo, y se puede descartar o quitar', async (t) => {
  await abrirInforme(t)
  await verPdf()
  assert.match(revision(), /Todavía no hay nada/)
  await pulsar('Descartar')
  assert.doesNotMatch(texto(), /informe\.pdf/)
  await verPdf()
  await pulsar('Usar este PDF')
  assert.match(revision(), /informe\.pdf/)
  await pulsar('Quitar el PDF')
  assert.doesNotMatch(texto(), /informe\.pdf/)
})

test('el borrador de un estudiante no pasa a otro', async (t) => {
  const { ir } = await abrirInforme(t)
  await verPdf()
  await pulsar('Usar este PDF')
  await ir(SOL.replace('0111', '0112'))
  await esperar('abrir otro informe', () => /Informe externo de (?!Sol)/.test(texto()) && texto().includes('Revisión'))
  assert.doesNotMatch(texto(), /informe\.pdf/)
})

test('la vista previa muestra cada página antes de poder usar el PDF', async (t) => {
  await abrirInforme(t)
  pintadas = 0
  await elegirPdf([crearPdf({ paginas: 3 })])
  await esperar('elegir el PDF', () => texto().includes('Usar este PDF'))
  await esperar('ver la página 1', () => texto().includes('Página 1 de 3'))
  assert.ok(pintadas > 0)
  await pulsar('Siguiente')
  await esperar('ver la página 2', () => texto().includes('Página 2 de 3'))
  await pulsar('Anterior')
  await esperar('volver a la página 1', () => texto().includes('Página 1 de 3'))
})

test('los enlaces, formularios y scripts del PDF no llegan a la página', async (t) => {
  await abrirInforme(t)
  const alerta = t.mock.fn()
  Object.assign(globalThis, { alert: alerta })
  const enlacesAntes = document.querySelectorAll('a').length
  await verPdf(crearPdf({
    extra: '/OpenAction<</S/JavaScript/JS(app.alert\\(1\\);alert\\(1\\))>>/AcroForm<</Fields[]>>',
    anotaciones: '/Annots[<</Type/Annot/Subtype/Link/Rect[0 0 200 300]/A<</S/URI/URI(https://example.test)>>>><</Type/Annot/Subtype/Widget/FT/Tx/T(campo)/Rect[0 0 90 90]>>]',
  }))
  assert.equal(document.querySelectorAll('a').length, enlacesAntes)
  assert.equal(document.querySelectorAll('.vista-pdf input, .vista-pdf iframe, .vista-pdf script').length, 0)
  assert.equal(alerta.mock.callCount(), 0)
})

type Aparato = 'video' | 'audio'
type Pista = EventTarget & { kind: Aparato; readyState: string; stop: () => void }

/** Cámara y micrófono falsos. Anota cada permiso pedido y cada pista entregada. */
function aparatos(t: TestContext, falla: Partial<Record<Aparato, string>> = {}) {
  const pedidos: Aparato[] = []
  const pistas: Pista[] = []
  const getUserMedia = async (pide: MediaStreamConstraints) => {
    assert.ok(!(pide.video && pide.audio), 'Cada canal pide solo su permiso')
    const kind = pide.video ? 'video' : 'audio'
    pedidos.push(kind)
    if (falla[kind]) throw new DOMException('', falla[kind])
    const pista = Object.assign(new EventTarget(), { kind, readyState: 'live', stop() { this.readyState = 'ended' } }) as Pista
    pistas.push(pista)
    return { getTracks: () => [pista], getVideoTracks: () => [pista], getAudioTracks: () => [pista] }
  }
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
  t.after(() => Reflect.deleteProperty(navigator, 'mediaDevices'))
  return { pedidos, pistas, apagados: () => pistas.every((p) => p.readyState === 'ended') }
}

// happy-dom no tiene video ni JPEG: se imita solo lo que usa la cámara.
Object.defineProperties(ventana.HTMLMediaElement.prototype, { srcObject: { value: null, writable: true } })
Object.defineProperties(ventana.HTMLVideoElement.prototype, { videoWidth: { value: 640 }, videoHeight: { value: 480 } })
let numeroDeFoto = 0
ventana.HTMLCanvasElement.prototype.toBlob = ((listo: (b: Blob) => void) => listo(new Blob([`foto ${++numeroDeFoto}`], { type: 'image/jpeg' }))) as never
// Direcciones temporales que siguen vivas.
const direcciones = new Map<string, Blob>()
const crearDireccion = URL.createObjectURL
const soltarDireccion = URL.revokeObjectURL
URL.createObjectURL = (b) => { const d = crearDireccion(b as Blob); direcciones.set(d, b as Blob); return d }
URL.revokeObjectURL = (d) => { direcciones.delete(d); soltarDireccion(d) }

async function abrirCamara() {
  if (!document.querySelector('video')) await pulsar('Abrir la cámara')
  await esperar('encender la cámara', () => document.querySelector('video'))
  await act(async () => { document.querySelector('video')!.dispatchEvent(new window.Event('loadeddata')) })
}
async function tomarFoto() {
  await abrirCamara()
  await pulsar('Tomar foto')
  await esperar('ver la foto', () => texto().includes('¿Se lee bien?'))
}

test('abrir la pantalla no pide permisos, y la cámara pide solo el suyo', async (t) => {
  const { pedidos } = aparatos(t)
  await abrirInforme(t)
  assert.deepEqual(pedidos, [])
  assert.match(texto(), /Fotografía solo el documento, sin niñas ni niños/)
  assert.equal(document.querySelector('input[capture]'), null)
  await abrirCamara()
  assert.deepEqual(pedidos, ['video'])
})

test('cancelar, descartar o repetir apaga la cámara y no deja la foto', async (t) => {
  const { apagados } = aparatos(t)
  await abrirInforme(t)
  await abrirCamara()
  await pulsar('Cancelar')
  assert.ok(apagados())
  await tomarFoto()
  assert.ok(apagados())
  await pulsar('Descartar')
  assert.equal(direcciones.size, 0)
  await tomarFoto()
  await pulsar('Repetir')
  await esperar('volver a la cámara', () => document.querySelector('video'))
  assert.equal(direcciones.size, 0)
  await pulsar('Cancelar')
  assert.ok(apagados())
  assert.match(revision(), /Todavía no hay nada/)
})

test('solo la foto usada llega a la revisión, con un máximo de 5', async (t) => {
  const { pedidos } = aparatos(t)
  await abrirInforme(t)
  for (let i = 1; i <= 5; i++) {
    await tomarFoto()
    await pulsar('Usar esta foto')
    assert.equal(document.querySelectorAll('.informe-fotos li').length, i)
  }
  await pulsar('Abrir la cámara')
  assert.equal(pedidos.length, 5)
  assert.match(texto(), /Ya tienes 5 fotos/)
  await pulsar('Quitar la foto 1')
  assert.equal(document.querySelectorAll('.informe-fotos li').length, 4)
  assert.equal(direcciones.size, 4)
})

for (const [error, mensaje] of [['NotAllowedError', 'No hay permiso para usar la cámara'], ['NotFoundError', 'No encontramos una cámara'], ['NotReadableError', 'No pudimos usar la cámara']]) {
  test(`cámara con ${error}: se explica y el PDF elegido sigue ahí`, async (t) => {
    aparatos(t, { video: error })
    await abrirInforme(t)
    await verPdf()
    await pulsar('Usar este PDF')
    await pulsar('Abrir la cámara')
    await esperar('ver el motivo', () => texto().includes(mensaje))
    assert.match(texto(), /Puedes agregar el informe como PDF/)
    assert.match(revision(), /informe\.pdf/)
  })
}

test('la cámara se apaga al ocultar la página, al salir y al cerrar sesión', async (t) => {
  const { apagados } = aparatos(t)
  const { ir } = await abrirInforme(t)
  await abrirCamara()
  Object.defineProperty(document, 'hidden', { value: true, configurable: true })
  await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  Reflect.deleteProperty(document, 'hidden')
  assert.ok(apagados())
  assert.match(texto(), /La cámara se apagó/)
  await abrirCamara()
  await ir('/inclusion')
  assert.ok(apagados())
  await ir(SOL)
  await esperar('abrir el informe', () => texto().includes('Abrir la cámara'))
  await tomarFoto()
  await pulsar('Usar esta foto')
  await abrirCamara()
  await pulsar('Cerrar sesión')
  assert.ok(apagados())
  assert.equal(direcciones.size, 0)
})

async function escribir(valor: string, campo = 'textarea') {
  const area = document.querySelector<HTMLTextAreaElement>(campo)!
  await act(async () => {
    Object.getOwnPropertyDescriptor(ventana.HTMLTextAreaElement.prototype, 'value')!.set!.call(area, valor)
    area.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
}

test('el resumen escrito aparece en la revisión y se conserva si falla la cámara', async (t) => {
  aparatos(t, { video: 'NotAllowedError' })
  await abrirInforme(t)
  await escribir('Le ayudan las pausas cortas.')
  await pulsar('Abrir la cámara')
  await esperar('ver el motivo', () => texto().includes('No hay permiso para usar la cámara'))
  assert.match(texto(), /o escribir un resumen/)
  assert.match(revision(), /Le ayudan las pausas cortas\./)
  assert.equal(document.querySelector('textarea')!.value, 'Le ayudan las pausas cortas.')
  await escribir('   ')
  assert.match(revision(), /Todavía no hay nada/)
})

const { servicio } = await vite.ssrLoadModule('/src/informes/servicio.ts')
const ID_SOL = SOL.split('/')[3]

test('nada se adjunta sin confirmar, y se adjunta solo lo revisado y solo al perfil confirmado', async (t) => {
  aparatos(t)
  const guardar = t.mock.method(servicio, 'guardar')
  await abrirInforme(t)
  await verPdf()
  await pulsar('Usar este PDF')
  await tomarFoto()
  await pulsar('Descartar')
  await abrirCamara()
  await pulsar('Adjuntar al perfil de Sol')
  assert.doesNotMatch(texto(), /Sí, adjuntar/)
  await tomarFoto()
  await pulsar('Adjuntar al perfil de Sol')
  assert.match(revision(), /usa o descarta lo que dejaste abierto en "Foto del informe"/)
  assert.doesNotMatch(texto(), /Sí, adjuntar/)
  const usada = [...direcciones.values()].at(-1)
  await pulsar('Usar esta foto')
  await escribir(' Resumen de ejemplo ')
  await pulsar('Adjuntar al perfil de Sol')
  assert.match(texto(), /¿Adjuntar al perfil de Sol, Inicial 2\?/)
  await pulsar('Seguir editando')
  assert.equal(guardar.mock.callCount(), 0)
  await pulsar('Adjuntar al perfil de Sol')
  await pulsar('Sí, adjuntar')
  await esperar('terminar', () => texto().includes('Simulación terminada'))
  assert.equal(guardar.mock.callCount(), 1)
  const [perfil, informe] = guardar.mock.calls[0].arguments
  assert.equal(perfil, ID_SOL)
  assert.equal(informe.pdf.name, 'informe.pdf')
  assert.deepEqual(informe.fotos, [usada])
  assert.equal(informe.resumen, 'Resumen de ejemplo')
  // Al terminar no queda nada y no se dice que se guardó.
  assert.match(texto(), /No se guardó nada de verdad/)
  assert.equal(direcciones.size, 0)
  await pulsar('Empezar otro informe')
  assert.match(revision(), /Todavía no hay nada/)
  assert.equal(document.querySelector('textarea')!.value, '')
})

for (const [resumen, mensaje] of [['error respuesta', 'no lo des por guardado'], ['error permiso', 'No se guardó nada'], ['error servidor', 'no pudo guardar']]) {
  test(`${resumen}: se explica y el informe sigue ahí, sin reintentos`, async (t) => {
    const guardar = t.mock.method(servicio, 'guardar')
    await abrirInforme(t)
    await escribir(resumen)
    await pulsar('Adjuntar al perfil de Sol')
    await pulsar('Sí, adjuntar')
    await esperar('ver el motivo', () => texto().includes(mensaje))
    assert.equal(document.querySelector('textarea')!.value, resumen)
    assert.equal(guardar.mock.callCount(), 1)
  })
}

test('sin conexión no se envía y el informe sigue ahí', async (t) => {
  await abrirInforme(t)
  await escribir('Resumen de ejemplo')
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  t.after(() => Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }))
  await pulsar('Adjuntar al perfil de Sol')
  await pulsar('Sí, adjuntar')
  await esperar('ver el motivo', () => texto().includes('No se envió nada'))
  assert.match(revision(), /Resumen de ejemplo/)
})

test('con la sesión vencida se borra todo y se pide entrar', async (t) => {
  const { router } = await abrirInforme(t)
  await escribir('error sesion')
  await pulsar('Adjuntar al perfil de Sol')
  await pulsar('Sí, adjuntar')
  await esperar('volver a entrar', () => router.state.location.pathname === '/login')
  assert.doesNotMatch(texto(), /error sesion|Inicial 2/)
})

test('si se sale durante el envío, se cancela y la respuesta tardía no cuenta', async (t) => {
  const respuesta = Promise.withResolvers<string>()
  const guardar = t.mock.method(servicio, 'guardar', () => respuesta.promise)
  const { ir } = await abrirInforme(t)
  await escribir('Resumen de ejemplo')
  await pulsar('Adjuntar al perfil de Sol')
  await pulsar('Sí, adjuntar')
  assert.ok(document.querySelector('.informe-vias')!.hasAttribute('inert'))
  await ir(SOL.replace('0111', '0112'))
  assert.equal(guardar.mock.calls[0].arguments[2].aborted, true)
  await act(async () => respuesta.resolve('ok'))
  await esperar('abrir otro informe', () => texto().includes('Todavía no hay nada'))
  assert.doesNotMatch(texto(), /Simulación terminada|Resumen de ejemplo/)
})

test('fuera del modo de prueba no se puede adjuntar y la pantalla lo dice', async (t) => {
  const normal = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } })
  t.after(() => normal.close())
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/cursos')) return Response.json({ cursos: [{ id: 'c1', nombre: 'Inicial 2', age_segment: 'INFANTIL' }] })
    if (url.endsWith('/estudiantes')) return Response.json({ estudiantes: [{ id: 'e1', alias: 'Sol', cursoId: 'c1', cursoNombre: 'Inicial 2' }] })
    throw new Error('Petición inesperada ' + url)
  })
  const { SubirInforme } = await normal.ssrLoadModule('/src/informes/SubirInforme.tsx')
  const sesion = { id: 'a', rol: 'DECE_INCLUSION', token: 'x', vence: new Date(Date.now() + 60_000).toISOString() }
  const Pagina = () => createElement(SubirInforme, { sesion, salir: null, onSesionTerminada: () => {} })
  const router = createMemoryRouter([{ path: '/:id', Component: Pagina }], { initialEntries: ['/e1'] })
  const contenedor = document.body.appendChild(document.createElement('div'))
  const raiz = createRoot(contenedor)
  t.after(async () => { await act(async () => raiz.unmount()); router.dispose(); contenedor.remove() })
  await act(async () => raiz.render(createElement(RouterProvider, { router })))
  await esperar('abrir el informe', () => texto().includes('Guardar y transcribir todavía no están disponibles'))
  await escribir('Resumen de ejemplo')
  await pulsar('Adjuntar al perfil de Sol')
  assert.doesNotMatch(texto(), /Sí, adjuntar|Simulación/)
  assert.match(texto(), /Guardar todavía no está disponible/)
  // Sin transcripción no tiene sentido grabar: no se pide el micrófono.
  const { pedidos } = aparatos(t)
  await pulsar('Grabar')
  assert.deepEqual(pedidos, [])
  assert.match(texto(), /Transcribir todavía no está disponible/)
})

// Grabadora falsa: al detenerse entrega un audio y avisa, como la real.
class GrabadoraFalsa {
  static isTypeSupported = () => true
  state = 'inactive'
  mimeType = 'audio/webm'
  ondataavailable?: (e: { data: Blob }) => void
  onstop?: () => void
  start() { this.state = 'recording' }
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['audio ficticio']) })
    this.onstop?.()
  }
}
Object.assign(globalThis, { MediaRecorder: GrabadoraFalsa })
ventana.HTMLMediaElement.prototype.pause = () => {}

async function grabar() {
  await act(async () => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
  await pulsar('Grabar')
}
const audios = () => [...direcciones.values()].filter((b) => b.type.startsWith('audio')).length

test('al confirmar la transcripción corregida queda el texto y se borra el audio', async (t) => {
  const { pedidos, apagados } = aparatos(t)
  const guardar = t.mock.method(servicio, 'guardar')
  await abrirInforme(t)
  await escribir('Escrito antes.')
  // Sin confirmar que es solo su voz, ni siquiera se pide el micrófono.
  await pulsar('Grabar')
  assert.deepEqual(pedidos, [])
  await grabar()
  assert.deepEqual(pedidos, ['audio'])
  assert.match(texto(), /Grabando tu voz/)
  assert.match(texto(), /0:00 de 3:00/)
  await pulsar('Adjuntar al perfil de Sol')
  assert.doesNotMatch(texto(), /Sí, adjuntar/)
  await pulsar('Detener')
  assert.ok(apagados())
  assert.equal(audios(), 1)
  await pulsar('Transcribir')
  await esperar('ver la transcripción', () => texto().includes('Corrige la transcripción'))
  await escribir('Texto corregido.', '.confirmar textarea')
  await pulsar('Usar este texto')
  assert.equal(document.querySelector('textarea')!.value, 'Escrito antes.\nTexto corregido.')
  assert.equal(audios(), 0)
  assert.equal(document.querySelector('audio'), null)
  await pulsar('Adjuntar al perfil de Sol')
  await pulsar('Sí, adjuntar')
  await esperar('terminar', () => texto().includes('Simulación terminada'))
  assert.deepEqual(guardar.mock.calls[0].arguments[1], { pdf: null, fotos: [], resumen: 'Escrito antes.\nTexto corregido.' })
})

for (const [error, mensaje] of [['NotAllowedError', 'No hay permiso para usar el micrófono'], ['NotFoundError', 'No encontramos un micrófono']]) {
  test(`micrófono con ${error}: se ofrecen las otras vías y no se pierde nada`, async (t) => {
    aparatos(t, { audio: error })
    await abrirInforme(t)
    await verPdf()
    await pulsar('Usar este PDF')
    await escribir('Escrito antes.')
    await grabar()
    await esperar('ver el motivo', () => texto().includes(mensaje))
    assert.match(texto(), /Puedes escribir el resumen, elegir un PDF o tomar una foto/)
    assert.match(revision(), /informe\.pdf/)
    assert.match(revision(), /Escrito antes\./)
  })
}

test('si falla la transcripción, el audio sigue para reintentar y se puede descartar', async (t) => {
  aparatos(t)
  t.mock.method(servicio, 'transcribir', async () => 'servidor')
  await abrirInforme(t)
  await grabar()
  await pulsar('Detener')
  await pulsar('Transcribir')
  await esperar('ver el motivo', () => texto().includes('No pudimos transcribir el audio'))
  assert.equal(audios(), 1)
  await pulsar('Descartar audio')
  assert.equal(audios(), 0)
  assert.match(revision(), /Todavía no hay nada/)
})

test('la grabación para a los 3 minutos y al ocultar la página', async (t) => {
  const { apagados } = aparatos(t)
  await abrirInforme(t)
  const ahora = Date.now()
  const reloj = t.mock.method(Date, 'now', () => ahora)
  await grabar()
  reloj.mock.mockImplementation(() => ahora + 180_000)
  await esperar('llegar al máximo', () => texto().includes('se detuvo al llegar al máximo'))
  reloj.mock.restore()
  assert.ok(apagados())
  await pulsar('Descartar audio')
  await grabar()
  Object.defineProperty(document, 'hidden', { value: true, configurable: true })
  await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  Reflect.deleteProperty(document, 'hidden')
  assert.ok(apagados())
  assert.match(texto(), /se detuvo porque saliste de la página/)
})

test('al salir o cerrar sesión se apaga el micrófono y se borra el audio', async (t) => {
  const { apagados } = aparatos(t)
  const { ir } = await abrirInforme(t)
  await grabar()
  await ir('/inclusion')
  assert.ok(apagados())
  await ir(SOL)
  await esperar('abrir el informe', () => document.querySelector('input[type=checkbox]'))
  await grabar()
  await pulsar('Detener')
  assert.equal(audios(), 1)
  await pulsar('Cerrar sesión')
  assert.ok(apagados())
  assert.equal(direcciones.size, 0)
})

test('un permiso de micrófono que llega después de salir no deja nada encendido', async (t) => {
  const permiso = Promise.withResolvers<unknown>()
  const pista = Object.assign(new EventTarget(), { readyState: 'live', stop() { this.readyState = 'ended' } })
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => permiso.promise }, configurable: true })
  t.after(() => Reflect.deleteProperty(navigator, 'mediaDevices'))
  const { ir } = await abrirInforme(t)
  await grabar()
  await ir('/inclusion')
  await act(async () => permiso.resolve({ getTracks: () => [pista], getAudioTracks: () => [pista] }))
  assert.equal(pista.readyState, 'ended')
})
