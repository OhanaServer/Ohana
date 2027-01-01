// Informes externos (OH-41). Usa el modo de prueba: todos los datos son ficticios.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, test, type TestContext } from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createServer } from 'vite'

const ventana = new Window({ url: 'http://localhost/' })
Object.assign(globalThis, {
  window: ventana, document: ventana.document, history: ventana.history, FormData: ventana.FormData,
  localStorage: ventana.localStorage, sessionStorage: ventana.sessionStorage,
  requestAnimationFrame: ventana.requestAnimationFrame.bind(ventana),
  cancelAnimationFrame: ventana.cancelAnimationFrame.bind(ventana),
  IS_REACT_ACT_ENVIRONMENT: true,
})
Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
ventana.setTimeout = setTimeout as never
const { createRoot } = await import('react-dom/client')
// En Node, la librería de PDF necesita la ruta real de su worker.
const WORKER_EN_NODE = {
  name: 'worker-en-node', enforce: 'pre' as const,
  load: (id: string) => id.endsWith('pdf.worker.min.mjs?url') ? `export default ${JSON.stringify(import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs'))}` : null,
}
// Vite sigue abierto durante las pruebas: el modo de prueba carga sus datos al usarlos.
const vite = await createServer({
  configFile: false, mode: 'prueba', logLevel: 'error',
  plugins: [WORKER_EN_NODE],
  server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
})
after(async () => {
  await vite.close()
  await ventana.happyDOM.close()
})
const { App } = await vite.ssrLoadModule('/src/App.tsx')
// Un segundo programa en modo normal, que las pruebas conectan a un servidor falso.
const viteNormal = await createServer({
  configFile: false, logLevel: 'error',
  plugins: [WORKER_EN_NODE], server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
})
after(() => viteNormal.close())
const { App: AppNormal } = await viteNormal.ssrLoadModule('/src/App.tsx')
const { crearPdf: crear } = await vite.ssrLoadModule('/src/informes/crearPdf.ts')
const { noAdmitidas, ordenar } = await vite.ssrLoadModule('/src/informes/servicio.ts')
const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs')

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

async function entrar(t: TestContext, correo: string, Programa = App) {
  const router = createMemoryRouter([{ path: '*', Component: Programa }], { initialEntries: ['/login'] })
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
/** PDF ficticio con un cuadro por página. "extra" agrega entradas al documento y "mala" es el objeto de la página 2. */
function crearPdf({ paginas = 1, extra = '', cola = '', anotaciones = '', mala = 0 } = {}): string {
  const objetos = [
    `<</Type/Catalog/Pages 2 0 R${extra}>>`,
    `<</Type/Pages/Count ${paginas}/Kids[${Array.from({ length: paginas }, (_, i) => `${i === 1 && mala || 4} 0 R`).join(' ')}]>>`,
    '<</Length 17>>\nstream\n10 10 50 50 re f\n\nendstream',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]/Contents 3 0 R${anotaciones}>>`,
    // Página con una imagen dañada: se dibujaría en blanco.
    ...(mala ? [
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]/Contents 6 0 R/Resources<</XObject<</Foto 7 0 R>>>>>>',
      '<</Length 28>>\nstream\n200 0 0 300 0 0 cm /Foto Do\nendstream',
      '<</Type/XObject/Subtype/Image/Width 64/Height 64/BitsPerComponent 8/ColorSpace/DeviceRGB/Filter/DCTDecode/Length 6>>\nstream\nbasura\nendstream',
    ] : []),
  ]
  let pdf = '%PDF-1.7\n'
  const lugares = objetos.map((o, i) => {
    const lugar = pdf.length
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`
    return `${String(lugar).padStart(10, '0')} 00000 n \n`
  })
  return `${pdf}xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${lugares.join('')}trailer\n<</Size ${objetos.length + 1}/Root 1 0 R${cola}>>\nstartxref\n${pdf.length}\n%%EOF`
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

test('mientras se abre un PDF elegido no se puede adjuntar, y si falla deja de estar pendiente', async (t) => {
  await abrirInforme(t)
  await escribir('Resumen')
  const leer = Blob.prototype.arrayBuffer
  let pausa = Promise.withResolvers<void>()
  t.mock.method(Blob.prototype, 'arrayBuffer', async function (this: Blob) { await pausa.promise; return leer.call(this) })
  const bloqueado = () => boton('Adjuntar al perfil de Sol').getAttribute('aria-disabled') === 'true'
  const noSePuede = async () => {
    assert.ok(bloqueado())
    assert.match(revision(), /dejaste abierto en "Archivo PDF"/)
    await pulsar('Adjuntar al perfil de Sol')
    assert.ok(!hayBoton('Sí, adjuntar') && !hayBoton('Preparando'))
  }
  assert.ok(!bloqueado())
  await elegirPdf(['<html>hola</html>'])
  await noSePuede()
  await act(async () => pausa.resolve())
  await esperar('ver el motivo', () => texto().includes('no es un PDF'))
  assert.ok(!bloqueado())
  // Con un archivo válido sigue pendiente hasta usarlo o descartarlo.
  pausa = Promise.withResolvers<void>()
  await elegirPdf([crearPdf()])
  await noSePuede()
  pausa.resolve()
  await esperar('ver la vista previa', () => /Página 1 de/.test(texto()))
  await noSePuede()
  await pulsar('Descartar')
  assert.ok(!bloqueado())
  // Un PDF dañado falla al abrir la vista previa.
  await elegirPdf(['%PDF-1.7\nbasura\n%%EOF'])
  await esperar('ver el motivo', () => texto().includes('está dañado'))
  assert.ok(!bloqueado())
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
const HORIZONTAL = '/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAAkAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAMF/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AkAWZoAAAAAAAAAAAAAAAAAAAAAD/2Q=='
const VERTICAL = '/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCABAACQDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAMF/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AkAWZoAAAAAAAAAAAAAAAAAAAAAD/2Q=='
/** JPEG real de 64x36 o 36x64. Los bytes extra van después del final de la imagen: la hacen única o más pesada. */
const jpeg = (extra: string | Uint8Array<ArrayBuffer> = '', base = HORIZONTAL) => new Blob([Buffer.from(base, 'base64'), extra], { type: 'image/jpeg' })
let numeroDeFoto = 0
ventana.HTMLCanvasElement.prototype.toBlob = ((listo: (b: Blob) => void) => listo(jpeg(`foto ${++numeroDeFoto}`))) as never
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

/** Cámara falsa en la que cada permiso se responde a mano: `responder[i]` contesta el pedido número i. */
function camaraLenta(t: TestContext) {
  const { pistas } = aparatos(t)
  const dar = navigator.mediaDevices.getUserMedia
  const responder: PromiseWithResolvers<void>[] = []
  navigator.mediaDevices.getUserMedia = async (pide) => {
    const permiso = Promise.withResolvers<void>()
    responder.push(permiso)
    await permiso.promise
    return dar(pide)
  }
  return { pistas, aceptar: (i: number) => act(async () => responder[i].resolve()), negar: (i: number) => act(async () => responder[i].reject(new DOMException('', 'NotAllowedError'))), pedidos: () => responder.length }
}
async function ocultar() {
  Object.defineProperty(document, 'hidden', { value: true, configurable: true })
  await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  Reflect.deleteProperty(document, 'hidden')
}

test('cámara: un permiso que llega después de ocultar la página no enciende nada, y se puede abrir otra vez', async (t) => {
  const { pistas, aceptar, pedidos } = camaraLenta(t)
  await abrirInforme(t)
  await pulsar('Abrir la cámara')
  assert.match(texto(), /Esperando el permiso de la cámara/)
  boton('Cancelar').focus()
  await ocultar()
  assert.doesNotMatch(texto(), /Esperando el permiso/)
  assert.match(texto(), /La cámara no se encendió porque saliste de la página/)
  assert.doesNotMatch(texto(), /se apagó/) // nunca estuvo encendida
  assert.equal(document.activeElement, boton('Abrir la cámara'))
  await aceptar(0)
  assert.deepEqual(pistas.map((p) => p.readyState), ['ended'])
  assert.equal(document.querySelector('video'), null)
  await pulsar('Abrir la cámara')
  assert.equal(pedidos(), 2)
  await aceptar(1)
  assert.ok(document.querySelector('video'))
  assert.deepEqual(pistas.map((p) => p.readyState), ['ended', 'live'])
  await ocultar()
  assert.match(texto(), /La cámara se apagó porque saliste de la página/)
  assert.deepEqual(pistas.map((p) => p.readyState), ['ended', 'ended'])
})

test('cámara: se puede cancelar mientras se espera el permiso, y uno tardío no enciende nada', async (t) => {
  const { pistas, aceptar, negar } = camaraLenta(t)
  await abrirInforme(t)
  assert.ok(!hayBoton('Cancelar'))
  await escribir('Resumen')
  await pulsar('Abrir la cámara')
  assert.match(revision(), /dejaste abierto en "Foto del informe"/)
  boton('Cancelar').focus()
  await pulsar('Cancelar')
  assert.equal(document.activeElement, boton('Abrir la cámara'))
  assert.doesNotMatch(texto(), /Esperando el permiso|se apagó|no se encendió/)
  assert.doesNotMatch(revision(), /dejaste abierto/)
  assert.ok(!hayBoton('Cancelar'))
  // Se abre otra vez antes de que llegue la primera respuesta: solo cuenta la segunda.
  await pulsar('Abrir la cámara')
  await aceptar(0)
  assert.deepEqual(pistas.map((p) => p.readyState), ['ended'])
  assert.match(texto(), /Esperando el permiso/)
  await aceptar(1)
  assert.deepEqual(pistas.map((p) => p.readyState), ['ended', 'live'])
  assert.ok(document.querySelector('video'))
  await pulsar('Cancelar')
  // Un "no" tardío tampoco muestra un error.
  await pulsar('Abrir la cámara')
  await pulsar('Cancelar')
  await negar(2)
  assert.doesNotMatch(texto(), /No hay permiso/)
  // Si se niega mientras el foco está en "Cancelar", el foco no se pierde.
  await pulsar('Abrir la cámara')
  boton('Cancelar').focus()
  await negar(3)
  assert.match(texto(), /No hay permiso para usar la cámara/)
  assert.equal(document.activeElement, boton('Abrir la cámara'))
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

const ID_SOL = SOL.split('/')[3]
const ID_MAR = ID_SOL.replace('0111', '0112')

// --- Modo normal: el mismo programa contra un servidor falso ---

const fallo = (status: number) => () => Response.json({ code: 'X', message: 'detalle interno' }, { status })
const sinRed = () => Promise.reject(new TypeError('Sin red'))
type Llamada = { que: string; init: RequestInit }
type AMedida = Record<string, (n: number, init: RequestInit) => Response | Promise<Response>>
const VOZ = `POST /api/v1/ninos/${ID_SOL}/voz?modo=libre`
const dictado = (dicho: string) => Response.json({ student_id: ID_SOL, texto: dicho, editable: true, registrado: false })

/** Abre el informe de Sol en el modo normal. La clave de `aMedida` es el método y la dirección. */
async function abrirNormal(t: TestContext, aMedida: AMedida = {}, alAbrir = /Para qué se usa/) {
  const llamadas: Llamada[] = []
  const consola = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => t.mock.method(console, m, () => {}))
  const real = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit = {}) => {
    if (!String(url).startsWith('/api/')) return real(url, init)
    const que = `${init.method ?? 'GET'} ${url}`
    llamadas.push({ que, init })
    if (aMedida[que]) return aMedida[que](llamadas.filter((l) => l.que === que).length, init)
    if (url.endsWith('/auth/institucional')) return Response.json({ id: 'a1', rol: 'DECE_INCLUSION', token: 'ficticio', vence: new Date(Date.now() + 60_000).toISOString() })
    if (url.endsWith('/auth/logout')) return new Response(null, { status: 204 })
    if (url.endsWith('/cursos')) return Response.json({ cursos: [{ id: 'c1', nombre: 'Inicial 2', age_segment: 'INFANTIL' }] })
    if (url.endsWith('/estudiantes')) return Response.json({ estudiantes: [{ id: ID_SOL, alias: 'Sol', cursoId: 'c1', cursoNombre: 'Inicial 2' }, { id: ID_MAR, alias: 'Mar', cursoId: 'c1', cursoNombre: 'Inicial 2' }] })
    if (url.endsWith('/expedientes')) return Response.json({ expedientes: [] }) // vacía con 200: hay permiso
    if (url.includes('/documentos?studentId=')) return Response.json({ documentos: [] })
    throw new Error('Petición inesperada ' + que)
  })
  const sesion = await entrar(t, 'inclusion@example.test', AppNormal)
  await sesion.ir(SOL)
  await esperar('abrir el informe', () => alAbrir.test(texto()))
  return { ...sesion, llamadas, consola, cuantas: (que: string) => llamadas.filter((l) => l.que === que).length }
}

/** Micrófono falso. `hablar` entrega sonido y `pista` dice si quedó encendido. */
function microfono(t: TestContext, permiso: () => Promise<void> = async () => {}) {
  const pista = { onended: null, detenida: false, stop() { this.detenida = true } }
  const nodos: { port: { onmessage: null | ((e: { data: Float32Array }) => void) } }[] = []
  let pedidos = 0
  class Contexto {
    state = 'running'; sampleRate = 48000; audioWorklet = { addModule: async () => {} }
    createMediaStreamSource() { return { connect() {} } }
    async close() { this.state = 'closed' }
  }
  class Nodo { port = { onmessage: null }; constructor() { nodos.push(this) } disconnect() {} }
  Object.assign(globalThis, { AudioContext: Contexto, AudioWorkletNode: Nodo })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async () => { pedidos++; await permiso(); return { getTracks: () => [pista], getAudioTracks: () => [pista] } },
  } })
  t.after(() => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
    Reflect.deleteProperty(globalThis, 'AudioContext')
    Reflect.deleteProperty(globalThis, 'AudioWorkletNode')
  })
  return { pista, pedidos: () => pedidos, hablar: () => nodos.at(-1)!.port.onmessage!({ data: new Float32Array(4800).fill(0.5) }) }
}
const resumenEscrito = () => document.querySelector('textarea')!.value
async function dictar() {
  await act(async () => document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click())
  await pulsar('Dictar')
}

test('voz: cada dictado se confirma, se agrega a lo escrito y no se guarda en ningún lado', async (t) => {
  const { pista, pedidos, hablar } = microfono(t)
  const { llamadas } = await abrirNormal(t, { [VOZ]: (n) => dictado(n === 1 ? 'le ayudan las pausas' : 'y avisar los cambios') })
  await escribir('Escrito antes:')
  await pulsar('Dictar') // sin confirmar que es solo su voz, ni siquiera se pide el micrófono
  assert.equal(pedidos(), 0)
  await dictar()
  assert.match(texto(), /Grabando tu voz, hasta 8 segundos/)
  hablar()
  await pulsar('Terminar dictado')
  assert.equal(pista.detenida, true)
  assert.equal(resumenEscrito(), 'Escrito antes: le ayudan las pausas')
  await pulsar('Dictar')
  assert.equal(pedidos(), 1)
  await dictar()
  hablar()
  await pulsar('Terminar dictado')
  assert.equal(resumenEscrito(), 'Escrito antes: le ayudan las pausas y avisar los cambios')
  await escribir('Corregido')
  assert.match(revision(), /Corregido/)
  assert.equal(document.querySelector('audio'), null)
  assert.ok(!llamadas.some((l) => l.que.includes('observaciones')))
})

for (const [status, mensaje] of [[403, /No tienes permiso para dictar/], [422, /No se entendió/], [503, /El dictado no está disponible/]] as const) {
  test(`voz: con ${status} se explica, no se pierde nada y se puede escribir`, async (t) => {
    const { hablar } = microfono(t)
    await abrirNormal(t, { [VOZ]: fallo(status) })
    await verPdf()
    await pulsar('Usar este PDF')
    await escribir('Escrito antes.')
    await dictar()
    hablar()
    await pulsar('Terminar dictado')
    assert.match(texto(), mensaje)
    assert.doesNotMatch(texto(), /detalle interno/)
    assert.equal(resumenEscrito(), 'Escrito antes.')
    assert.match(revision(), /informe\.pdf/)
    await escribir('Escrito a mano.')
    assert.match(revision(), /Escrito a mano/)
  })
}

test('voz: sin permiso de micrófono se ofrece escribir', async (t) => {
  microfono(t, async () => { throw Object.assign(new Error(), { name: 'NotAllowedError' }) })
  await abrirNormal(t)
  await dictar()
  assert.match(texto(), /No hay permiso para usar el micrófono.*Puedes escribir el resumen/)
})

test('voz: cancelar, ocultar la página, salir o cerrar sesión apagan el micrófono y descartan lo pendiente', async (t) => {
  const tarde = Promise.withResolvers<Response>()
  const { pista, hablar } = microfono(t)
  const { ir, llamadas } = await abrirNormal(t, { [VOZ]: () => tarde.promise })
  const apagado = () => { const si = pista.detenida; pista.detenida = false; return si }
  await dictar()
  await pulsar('Cancelar dictado')
  assert.ok(apagado())
  await dictar()
  Object.defineProperty(document, 'hidden', { value: true, configurable: true })
  await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')) })
  Reflect.deleteProperty(document, 'hidden')
  assert.ok(apagado())
  assert.equal(llamadas.filter((l) => l.que === VOZ).length, 0)
  await dictar()
  hablar()
  await pulsar('Terminar dictado')
  await ir(SOL.replace('0111', '0112'))
  assert.equal(llamadas.find((l) => l.que === VOZ)!.init.signal!.aborted, true)
  await act(async () => tarde.resolve(dictado('texto de Sol')))
  await esperar('abrir otro informe', () => texto().includes('Informe externo de Mar') && texto().includes('Revisión'))
  assert.equal(resumenEscrito(), '')
  apagado()
  await dictar()
  await pulsar('Cerrar sesión')
  assert.ok(apagado())
})

test('voz: un permiso que llega después de salir no deja nada encendido', async (t) => {
  const permiso = Promise.withResolvers<void>()
  const { pista } = microfono(t, () => permiso.promise)
  const { ir } = await abrirNormal(t)
  await dictar()
  await ir('/inclusion')
  await act(async () => permiso.resolve())
  assert.equal(pista.detenida, true)
})

test('voz: el modo de prueba usa un texto de ejemplo y lo dice', async (t) => {
  const { hablar } = microfono(t)
  await abrirInforme(t)
  assert.match(texto(), /tu audio no se envía y el texto es un ejemplo/)
  await dictar()
  hablar()
  await pulsar('Terminar dictado')
  await esperar('recibir el texto', () => /Texto de ejemplo/.test(resumenEscrito()))
})

// --- PDF de las fotos y el resumen ---
/** Abre un PDF y devuelve el texto y las fotos dibujadas en cada página. */
async function abrirPdf(bytes: Uint8Array) {
  const documento = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const paginas: { texto: string; fotos: string[]; horizontal: boolean }[] = []
  for (let n = 1; n <= documento.numPages; n++) {
    const pagina = await documento.getPage(n)
    const { items } = await pagina.getTextContent()
    const { fnArray, argsArray } = await pagina.getOperatorList()
    const { width, height } = pagina.getViewport({ scale: 1 })
    paginas.push({
      texto: items.map((i) => 'str' in i ? i.str + (i.hasEOL ? ' ' : '') : '').join('').replace(/ +/g, ' '),
      fotos: fnArray.flatMap((f, i) => f === OPS.paintImageXObject ? [`${argsArray[i][1]}x${argsArray[i][2]}`] : []),
      horizontal: width > height,
    })
  }
  await documento.loadingTask.destroy()
  return paginas
}
const FECHA = new Date('2027-01-01T03:00:00.000Z') // en Ecuador todavía es 31 de diciembre

test('PDF: tildes, ñ, alias, fecha y todas las fotos, sin cambiar sus bytes', async () => {
  const fotos = [jpeg('uno'), jpeg('dos', VERTICAL), jpeg('tres')]
  const resumen = 'La niña pidió más pausas: ¿qué ayudó? ¡Mucho! «Señas», “pingüino” – ÁÉÍÓÚÑ áéíóúñ ü…\nSegunda línea.'
  const { bytes, reducidas } = await crear({ alias: 'Colibrí Ñandú', fecha: FECHA, resumen, fotos })
  assert.equal(reducidas, false)
  const paginas = await abrirPdf(bytes)
  assert.equal(paginas.length, 4)
  assert.ok(paginas[0].texto.includes('La niña pidió más pausas: ¿qué ayudó? ¡Mucho! «Señas», “pingüino” – ÁÉÍÓÚÑ áéíóúñ ü…'), paginas[0].texto)
  assert.match(paginas[0].texto, /Segunda línea\./)
  assert.deepEqual(paginas.map((p) => p.fotos), [[], ['64x36'], ['36x64'], ['64x36']])
  assert.deepEqual(paginas.map((p) => p.horizontal), [false, true, false, true])
  paginas.forEach((p, i) => {
    assert.match(p.texto, /Informe externo de Colibrí Ñandú\. 31 de diciembre de 2026/)
    assert.match(p.texto, new RegExp(`Página ${i + 1} de 4`))
  })
  for (const foto of fotos) assert.ok(Buffer.from(bytes).includes(Buffer.from(await foto.arrayBuffer())))
  // El título no lleva datos del estudiante.
  const abierto = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const { info } = await abierto.getMetadata() as { info: { Title?: string; Language?: string } }
  await abierto.loadingTask.destroy()
  assert.deepEqual([info.Title, info.Language], ['Informe externo', 'es'])
  // Lo que exige el servidor.
  const crudo = Buffer.from(bytes).toString('latin1')
  assert.match(crudo.slice(0, 8), /^%PDF-[12]\.\d/)
  assert.ok(crudo.slice(-1024).includes('%%EOF'))
})

test('PDF: un texto largo pasa de página sin perder palabras', async () => {
  const palabras = Array.from({ length: 2500 }, (_, i) => `señal${i}`)
  const { bytes } = await crear({ alias: 'Sol', fecha: FECHA, resumen: palabras.join(' '), fotos: [] })
  const paginas = await abrirPdf(bytes)
  assert.ok(paginas.length > 3)
  const leidas = paginas.map((p) => p.texto).join(' ').match(/señal\d+/g)
  assert.deepEqual(leidas, palabras)
})

test('PDF: solo fotos, sin una página vacía al inicio', async () => {
  const { bytes } = await crear({ alias: 'Sol', fecha: FECHA, resumen: '', fotos: [1, 2, 3, 4, 5].map((n) => jpeg(String(n))) })
  assert.deepEqual((await abrirPdf(bytes)).map((p) => p.fotos.length), [1, 1, 1, 1, 1])
})

test('PDF: si pesa más de 5 MB reduce las fotos, y si ni así cabe lo dice', async (t) => {
  const medidas: number[] = []
  Object.assign(globalThis, { createImageBitmap: async () => ({ width: 3000, height: 2000, close() {} }) })
  t.after(() => Reflect.deleteProperty(globalThis, 'createImageBitmap'))
  let peso = 0
  t.mock.method(ventana.HTMLCanvasElement.prototype, 'toBlob', function (this: { width: number }, listo: (b: Blob) => void) {
    medidas.push(this.width)
    listo(jpeg(new Uint8Array(this.width > 1600 ? 3 * MB : peso)))
  } as never)
  const fotos = [jpeg(new Uint8Array(3 * MB)), jpeg(new Uint8Array(3 * MB))]
  const creado = await crear({ alias: 'Sol', fecha: FECHA, resumen: '', fotos })
  assert.equal(creado.reducidas, true)
  assert.ok(creado.bytes.length <= 5 * MB)
  assert.deepEqual(medidas, [1920, 1920, 1600, 1600])
  assert.deepEqual((await abrirPdf(creado.bytes)).map((p) => p.fotos.length), [1, 1])
  peso = 3 * MB
  assert.equal(await crear({ alias: 'Sol', fecha: FECHA, resumen: '', fotos }), null)
})

test('PDF: las letras que no se pueden escribir se detectan antes', () => {
  assert.deepEqual(noAdmitidas(ordenar('Señal 😀 bien ❤️ 😀')), ['😀', '❤'])
  assert.deepEqual(noAdmitidas(ordenar('nin\u0303a\tpidio\u0301\r\n“pausa”')), [])
  assert.equal(ordenar('nin\u0303a\r\nb'), 'niña\nb')
})

// --- Guardado ---
const SUBIR = 'POST /api/v1/documentos'
const LISTAR = `GET /api/v1/documentos?studentId=${ID_SOL}`
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const enviado = (init: RequestInit) => Buffer.from(JSON.parse(String(init.body)).contenidoBase64, 'base64')
const documento = (bytes: Uint8Array) => ({ id: randomUUID(), studentId: ID_SOL, contentType: 'application/pdf', sizeBytes: bytes.length, sha256: sha(bytes), createdAt: '2026-12-31T00:00:00.000Z' })
/** Servidor que guarda de verdad en `lista`. */
function almacen() {
  const lista: ReturnType<typeof documento>[] = []
  const guardar = (init: RequestInit) => {
    const nuevo = documento(enviado(init))
    lista.push(nuevo)
    return Response.json({ documento: nuevo }, { status: 201 })
  }
  return { lista, guardar, listar: () => Response.json({ documentos: lista }) }
}
async function revisar() {
  await pulsar('Adjuntar al perfil de Sol')
  await esperar('revisar lo que se envía', () => /¿Adjuntar al perfil de Sol, Inicial 2\?/.test(texto()))
  await verTodo()
}
const listoParaEnviar = () => boton('Sí, adjuntar').getAttribute('aria-disabled') === 'false'
/** Pasa todas las páginas de los archivos que se van a enviar. */
async function verTodo() {
  await esperar('ver los archivos', () => {
    const vistas = Array.from(document.querySelectorAll('.informe-revision .vista-pdf'))
    return vistas.length > 0 && vistas.length === document.querySelectorAll('.informe-revision .ficha').length && vistas.every((v) => /Página \d+ de/.test(v.textContent!))
  })
  for (const vista of document.querySelectorAll('.informe-revision .vista-pdf')) {
    const siguiente = Array.from(vista.querySelectorAll('button')).find((b) => b.textContent === 'Siguiente')
    for (let n = 2; siguiente && siguiente.getAttribute('aria-disabled') === 'false'; n++) {
      await act(async () => siguiente.click())
      await esperar(`ver la página ${n}`, () => vista.textContent!.includes(`Página ${n} de`))
    }
  }
  await esperar('poder adjuntar', listoParaEnviar)
}
async function adjuntar() {
  await revisar()
  await pulsar('Sí, adjuntar')
}
async function conPdf() {
  await verPdf()
  await pulsar('Usar este PDF')
}
const hayBoton = (nombre: string) => Array.from(document.querySelectorAll('button')).some((b) => b.textContent?.startsWith(nombre))
const cuando = (mensaje: RegExp) => esperar(String(mensaje), () => mensaje.test(texto()))

test('guardar: el PDF va sin cambios, las fotos y el resumen en otro, y solo se dice guardado con la confirmación', async (t) => {
  aparatos(t)
  const { guardar } = almacen()
  const pausa = Promise.withResolvers<void>()
  const { llamadas, cuantas, consola } = await abrirNormal(t, { [SUBIR]: async (_n, init) => { await pausa.promise; return guardar(init) } })
  assert.doesNotMatch(texto(), /no está disponible|Modo de prueba|simulaci/)
  await conPdf()
  await tomarFoto()
  await pulsar('Adjuntar al perfil de Sol') // hay una foto sin decidir
  assert.match(revision(), /usa o descarta lo que dejaste abierto en "Foto del informe"/)
  const usada = Buffer.from(await [...direcciones.values()].at(-1)!.arrayBuffer())
  await pulsar('Usar esta foto')
  await escribir(' La niña pidió una pausa ')
  await revisar()
  assert.match(revision(), /PDF elegido: informe\.pdf.*PDF con 1 foto y el resumen/)
  assert.equal(document.querySelectorAll('.informe-revision canvas').length, 2)
  await pulsar('Seguir editando')
  assert.equal(cuantas(SUBIR), 0)
  await revisar()
  const si = boton('Sí, adjuntar')
  await act(async () => { si.click(); si.click() })
  assert.match(texto(), /Enviando/)
  assert.doesNotMatch(texto(), /[Gg]uardado/)
  assert.equal(cuantas(SUBIR), 1)
  await act(async () => pausa.resolve())
  await cuando(/El servidor confirmó que guardó los 2 archivos de Sol/)
  assert.equal(cuantas(SUBIR), 2)
  assert.equal(cuantas(LISTAR), 1)
  const envios = llamadas.filter((l) => l.que === SUBIR)
  for (const { init } of envios) {
    const { studentId, contentType } = JSON.parse(String(init.body))
    assert.deepEqual([studentId, contentType], [ID_SOL, 'application/pdf'])
  }
  assert.equal(enviado(envios[0].init).toString('latin1'), crearPdf())
  const segundo = enviado(envios[1].init)
  assert.ok(segundo.includes(usada))
  const paginas = await abrirPdf(segundo)
  assert.equal(paginas.length, 2)
  assert.match(paginas[0].texto, /Informe externo de Sol.*La niña pidió una pausa/)
  // No queda nada en la página, el navegador ni la consola.
  assert.equal(direcciones.size, 0)
  assert.deepEqual(consola.map((m) => m.mock.callCount()), [0, 0, 0, 0, 0])
  assert.deepEqual(Object.keys(ventana.localStorage), ['ohana-ajustes-visuales'])
  assert.equal(ventana.sessionStorage.length, 0)
  await pulsar('Empezar otro informe')
  assert.match(revision(), /Todavía no hay nada/)
  assert.equal(resumenEscrito(), '')
})

test('revisión: no se puede adjuntar un PDF de 3 páginas sin verlas todas', async (t) => {
  const { cuantas } = await abrirNormal(t)
  const siguiente = async (zona: string, pagina: number) => {
    const b = Array.from(document.querySelectorAll(`${zona} button`)).find((x) => x.textContent === 'Siguiente') as HTMLButtonElement
    await act(async () => b.click())
    await esperar(`ver la página ${pagina}`, () => document.querySelector(zona)!.textContent!.includes(`Página ${pagina} de 3`))
  }
  const abrirRevision = async () => {
    await pulsar('Adjuntar al perfil de Sol')
    await esperar('ver el archivo', () => /Página 1 de 3/.test(revision()))
  }
  await verPdf(crearPdf({ paginas: 3 }))
  await pulsar('Usar este PDF')
  await abrirRevision()
  assert.ok(!listoParaEnviar(), 'se pudo adjuntar viendo solo la página 1')
  await pulsar('Sí, adjuntar')
  assert.equal(cuantas(SUBIR), 0)
  assert.match(revision(), /Faltan 2 páginas por ver/)
  await siguiente('.informe-revision', 2)
  assert.match(revision(), /Falta 1 página por ver/)
  assert.ok(!listoParaEnviar())
  await siguiente('.informe-revision', 3)
  assert.match(revision(), /Viste todas las páginas/)
  assert.ok(listoParaEnviar())
  // Las que se ven al elegir el PDF también cuentan, pero solo para ese archivo.
  await pulsar('Seguir editando')
  await verPdf(crearPdf({ paginas: 3 }))
  await siguiente('.vista-pdf', 2)
  await siguiente('.vista-pdf', 3)
  await pulsar('Usar este PDF')
  await abrirRevision()
  await esperar('poder adjuntar', listoParaEnviar)
  await pulsar('Seguir editando')
  await verPdf(crearPdf({ paginas: 3 }))
  await pulsar('Usar este PDF')
  await abrirRevision()
  assert.match(revision(), /Faltan 2 páginas por ver/)
  assert.ok(!listoParaEnviar())
})

for (const [caso, mala, total] of [['no se puede abrir', 9, 2], ['tiene una imagen dañada', 5, 3]] as const) {
  test(`revisión: si una página ${caso}, no se puede adjuntar y se explica`, async (t) => {
    const { cuantas } = await abrirNormal(t)
    await verPdf(crearPdf({ paginas: 3, mala }))
    await pulsar('Usar este PDF')
    await pulsar('Adjuntar al perfil de Sol')
    await esperar('ver el archivo', () => revision().includes(`Página 1 de ${total}`))
    await pulsar('Siguiente')
    await esperar('ver el motivo', () => /No pudimos mostrar la página 2.*no se puede adjuntar/.test(revision()))
    if (total === 3) {
      await pulsar('Siguiente')
      await esperar('ver la página 3', () => /Página 3 de 3/.test(revision()))
    }
    assert.match(revision(), /Falta 1 página por ver/)
    await pulsar('Sí, adjuntar')
    assert.ok(!listoParaEnviar())
    assert.equal(cuantas(SUBIR), 0)
  })
}

test('guardar: un PDF que ya está en el servidor no se envía otra vez', async (t) => {
  const { lista, guardar, listar } = almacen()
  lista.push(documento(Buffer.from(crearPdf(), 'latin1')))
  const { llamadas, cuantas } = await abrirNormal(t, { [SUBIR]: (_n, init) => guardar(init), [LISTAR]: listar })
  await conPdf()
  await adjuntar()
  await cuando(/PDF elegido: informe\.pdf\. Ya estaba guardado\. No se envió otra vez/)
  assert.equal(cuantas(SUBIR), 0)
  // Con otro archivo nuevo, se envía solo ese.
  await pulsar('Empezar otro informe')
  await conPdf()
  await escribir('Resumen')
  await adjuntar()
  await cuando(/Ya estaba guardado/)
  assert.equal(cuantas(SUBIR), 1)
  assert.notEqual(sha(enviado(llamadas.find((l) => l.que === SUBIR)!.init)), lista[0].sha256)
})

test('guardar: si no se puede consultar la lista no se envía nada, y se puede reintentar', async (t) => {
  const { guardar, listar } = almacen()
  const { cuantas } = await abrirNormal(t, { [SUBIR]: (_n, init) => guardar(init), [LISTAR]: (n) => n === 1 ? sinRed() : n === 2 ? fallo(500)() : listar() })
  await escribir('Resumen')
  await adjuntar()
  await cuando(/No hay conexión para comprobar.*todavía no se envió/)
  await pulsar('Reintentar')
  await cuando(/No pudimos comprobar la lista/)
  assert.equal(cuantas(SUBIR), 0)
  assert.equal(resumenEscrito(), 'Resumen')
  await pulsar('Reintentar')
  await cuando(/El servidor confirmó/)
  assert.equal(cuantas(SUBIR), 1)
})

test('guardar: si uno falla se dice cuál y se completa solo ese', async (t) => {
  const { lista, guardar, listar } = almacen()
  const { llamadas, cuantas } = await abrirNormal(t, { [SUBIR]: (n, init) => n === 2 ? fallo(503)() : guardar(init), [LISTAR]: listar })
  await conPdf()
  await escribir('Resumen')
  await adjuntar()
  await cuando(/servicio de documentos no está disponible/)
  assert.match(revision(), /PDF elegido: informe\.pdf ?Guardado\..*PDF con el resumen ?Sin enviar\./)
  assert.doesNotMatch(texto(), /El servidor confirmó/)
  await pulsar('Enviar lo que falta')
  await cuando(/El servidor confirmó/)
  assert.equal(cuantas(LISTAR), 2) // antes de cada envío
  const envios = llamadas.filter((l) => l.que === SUBIR).map((l) => sha(enviado(l.init)))
  assert.equal(envios.length, 3)
  assert.equal(envios[1], envios[2]) // los mismos bytes
  assert.equal(lista.length, 2)
})

test('guardar: sin respuesta no se afirma nada; Comprobar lo encuentra y no se envía otra vez', async (t) => {
  const { guardar, listar } = almacen()
  const { cuantas } = await abrirNormal(t, { [SUBIR]: (_n, init) => { guardar(init); return sinRed() }, [LISTAR]: listar })
  await escribir('Resumen')
  await adjuntar()
  await cuando(/No sabemos si se guardó/)
  assert.doesNotMatch(revision(), /Guardado|No se guardó|falló/)
  for (const nombre of ['Enviar otra vez', 'Enviar lo que falta', 'Seguir editando']) assert.ok(!hayBoton(nombre), nombre)
  assert.equal(cuantas(LISTAR), 1) // la de antes de enviar: después nada se hace solo
  await pulsar('Comprobar')
  await cuando(/El servidor confirmó/)
  assert.equal(cuantas(SUBIR), 1)
})

test('guardar: si no aparece se puede enviar otra vez con aviso, y antes se vuelve a comprobar', async (t) => {
  await t.test('no llegó: se envían los mismos bytes', async (t) => {
    const { guardar, listar } = almacen()
    const { llamadas, cuantas } = await abrirNormal(t, { [SUBIR]: (n, init) => n === 1 ? fallo(500)() : guardar(init), [LISTAR]: listar })
    await escribir('Resumen')
    await adjuntar()
    await cuando(/No sabemos si se guardó/)
    await pulsar('Comprobar')
    await cuando(/podría quedar duplicado/)
    assert.equal(cuantas(SUBIR), 1)
    const b = boton('Enviar otra vez')
    await act(async () => { b.click(); b.click() })
    await cuando(/El servidor confirmó/)
    const envios = llamadas.filter((l) => l.que === SUBIR).map((l) => sha(enviado(l.init)))
    assert.equal(envios.length, 2)
    assert.equal(envios[0], envios[1])
    assert.equal(cuantas(LISTAR), 3)
  })
  await t.test('llegó tarde: no se duplica', async (t) => {
    const { lista, listar } = almacen()
    let tarde: Buffer
    const { cuantas } = await abrirNormal(t, { [SUBIR]: (_n, init) => { tarde = enviado(init); return sinRed() }, [LISTAR]: listar })
    await escribir('Resumen')
    await adjuntar()
    await cuando(/No sabemos si se guardó/)
    await pulsar('Comprobar')
    await cuando(/podría quedar duplicado/)
    lista.push(documento(tarde!))
    await pulsar('Enviar otra vez')
    await cuando(/El servidor confirmó/)
    assert.equal(cuantas(SUBIR), 1)
  })
})

test('guardar: si la consulta también falla no se puede reenviar', async (t) => {
  const { cuantas } = await abrirNormal(t, { [SUBIR]: sinRed, [LISTAR]: (n) => n <= 2 ? Response.json({ documentos: [] }) : n === 3 ? sinRed() : fallo(500)() })
  await escribir('Resumen')
  await adjuntar()
  await cuando(/No sabemos si se guardó/)
  await pulsar('Comprobar')
  await cuando(/podría quedar duplicado/)
  await pulsar('Enviar otra vez')
  await cuando(/No hay conexión para comprobar/)
  assert.ok(!hayBoton('Enviar otra vez'))
  await pulsar('Comprobar')
  await cuando(/No pudimos comprobar la lista/)
  assert.ok(!hayBoton('Enviar otra vez'))
  assert.equal(cuantas(SUBIR), 1)
})

test('guardar: un rechazo del segundo intento no prueba que el primero no se guardó', async (t) => {
  await abrirNormal(t, { [SUBIR]: (n) => n === 1 ? sinRed() : fallo(413)(), [LISTAR]: () => Response.json({ documentos: [] }) })
  await escribir('Resumen')
  await adjuntar()
  await cuando(/No sabemos si se guardó/)
  await pulsar('Comprobar')
  await cuando(/podría quedar duplicado/)
  await pulsar('Enviar otra vez')
  await cuando(/pesa demasiado/)
  assert.match(revision(), /Sin confirmar\..*No sabemos si se guardó/)
})

test('guardar: una respuesta con otra huella no cuenta como confirmación', async (t) => {
  await abrirNormal(t, { [SUBIR]: () => Response.json({ documento: documento(Buffer.from('otro')) }, { status: 201 }) })
  await escribir('Resumen')
  await adjuntar()
  await cuando(/No sabemos si se guardó/)
  assert.doesNotMatch(texto(), /El servidor confirmó/)
})

for (const [status, mensaje, envios] of [[400, /no aceptó este archivo/, 2], [413, /pesa demasiado/, 2], [503, /no está disponible ahora/, 1]] as const) {
  test(`guardar: ${status} se explica sin reintentar, y el informe sigue ahí`, async (t) => {
    const { cuantas } = await abrirNormal(t, { [SUBIR]: fallo(status) })
    await conPdf()
    await escribir('Resumen')
    await adjuntar()
    await cuando(mensaje)
    assert.equal(cuantas(SUBIR), envios)
    assert.equal(cuantas(LISTAR), 1)
    assert.doesNotMatch(texto(), /detalle interno/)
    await pulsar('Seguir editando')
    assert.match(revision(), /informe\.pdf.*Resumen/)
  })
}

test('guardar: con 401 se borra todo y se pide entrar', async (t) => {
  const { router } = await abrirNormal(t, { [SUBIR]: fallo(401) })
  await escribir('Texto privado')
  await adjuntar()
  await esperar('volver a entrar', () => router.state.location.pathname === '/login')
  assert.doesNotMatch(texto(), /Texto privado|Sol/)
})

test('guardar: sin conexión no se envía y se puede completar después', async (t) => {
  const { guardar, listar } = almacen()
  const { cuantas } = await abrirNormal(t, { [SUBIR]: (_n, init) => guardar(init), [LISTAR]: listar })
  await escribir('Resumen')
  await revisar()
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  t.after(() => Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }))
  await pulsar('Sí, adjuntar')
  await cuando(/No hay conexión\. Todavía no se envió/)
  assert.equal(cuantas(SUBIR), 0)
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  await pulsar('Enviar lo que falta')
  await cuando(/El servidor confirmó/)
  assert.equal(cuantas(SUBIR), 1)
})

test('guardar: al cambiar de estudiante se cancela y la respuesta tardía no cuenta', async (t) => {
  const { guardar } = almacen()
  const pausa = Promise.withResolvers<void>()
  const { ir, llamadas } = await abrirNormal(t, { [SUBIR]: async (_n, init) => { await pausa.promise; return guardar(init) } })
  await conPdf()
  await escribir('Texto de Sol')
  await adjuntar()
  assert.ok(document.querySelector('.informe-vias')!.hasAttribute('inert'))
  await ir(SOL.replace('0111', '0112'))
  const { init } = llamadas.find((l) => l.que === SUBIR)!
  assert.equal(init.signal!.aborted, true)
  await act(async () => pausa.resolve())
  await cuando(/Informe externo de Mar.*Todavía no hay nada para el perfil de Mar/)
  assert.doesNotMatch(texto(), /Sol|informe\.pdf|confirmó/)
  assert.equal(llamadas.filter((l) => l.que === SUBIR).length, 1)
})

test('guardar: con emojis en el resumen se avisa antes y no se quitan solos', async (t) => {
  const { cuantas } = await abrirNormal(t)
  await escribir('Va mejor 😀')
  await pulsar('Adjuntar al perfil de Sol')
  assert.match(revision(), /no puede escribir esto del resumen: 😀/)
  assert.equal(resumenEscrito(), 'Va mejor 😀')
  assert.equal(cuantas(SUBIR), 0)
})

// --- Permiso del historial ---
const EXPEDIENTES = `GET /api/v1/ninos/${ID_SOL}/expedientes`
const conPermiso = () => Response.json({ expedientes: [] })
/** Permite las primeras `veces` consultas y después responde 403. Se consulta al abrir, antes de la lista y antes de cada archivo. */
const retirarTras = (veces: number) => (n: number) => n <= veces ? conPermiso() : fallo(403)()
/** El formulario se cerró y no queda nada del borrador. */
function sinBorrador() {
  assert.ok(!document.querySelector('.informe'), 'el formulario sigue abierto')
  assert.doesNotMatch(texto(), /informe\.pdf|Texto privado/)
  assert.equal(direcciones.size, 0)
}

test('permiso: sin permiso al abrir no aparece el formulario', async (t) => {
  const { cuantas } = await abrirNormal(t, { [EXPEDIENTES]: fallo(403) }, /no tiene permiso para el historial|Para qué se usa/)
  sinBorrador()
  assert.match(texto(), /no tiene permiso para el historial/)
  assert.ok(!hayBoton('Reintentar'))
  assert.doesNotMatch(texto(), /detalle interno/)
  assert.equal(cuantas(EXPEDIENTES), 1)
})

test('permiso: si falla la comprobación al abrir se puede reintentar', async (t) => {
  await abrirNormal(t, { [EXPEDIENTES]: (n) => n === 1 ? sinRed() : n === 2 ? fallo(500)() : conPermiso() }, /No hay conexión|Para qué se usa/)
  sinBorrador()
  await pulsar('Reintentar')
  await cuando(/Ohana no pudo responder/)
  await pulsar('Reintentar')
  await cuando(/Para qué se usa/)
})

test('permiso: retirado antes de enviar, no se envía nada y se borra el borrador', async (t) => {
  aparatos(t)
  const { cuantas } = await abrirNormal(t, { [EXPEDIENTES]: retirarTras(1) })
  await conPdf()
  await tomarFoto()
  await pulsar('Usar esta foto')
  await escribir('Texto privado')
  await adjuntar()
  await cuando(/Cerramos el informe/)
  assert.equal(cuantas(SUBIR), 0)
  sinBorrador()
  assert.doesNotMatch(texto(), /se guardó|sin confirmar/)
})

test('permiso: retirado entre el primer y el segundo archivo, se dice cuál se guardó', async (t) => {
  const { guardar } = almacen()
  const { cuantas } = await abrirNormal(t, { [SUBIR]: (_n, init) => guardar(init), [EXPEDIENTES]: retirarTras(3) })
  await conPdf()
  await escribir('Texto privado')
  await adjuntar()
  await cuando(/Cerramos el informe.*Antes de eso se guardó en el servidor: el PDF que elegiste\./)
  assert.equal(cuantas(SUBIR), 1)
  sinBorrador()
})

test('permiso: retirado antes de confirmar un PDF que ya estaba guardado, no se pide la lista ni se dice guardado', async (t) => {
  const { lista, guardar, listar } = almacen()
  lista.push(documento(Buffer.from(crearPdf(), 'latin1')))
  const { cuantas } = await abrirNormal(t, { [SUBIR]: (_n, init) => guardar(init), [LISTAR]: listar, [EXPEDIENTES]: retirarTras(1) })
  await conPdf()
  await adjuntar()
  await cuando(/Cerramos el informe|Informe guardado/)
  assert.match(texto(), /Cerramos el informe/)
  assert.equal(cuantas(LISTAR), 0)
  assert.equal(cuantas(SUBIR), 0)
  sinBorrador()
  assert.doesNotMatch(texto(), /[Gg]uardado|se guardó/)
})

test('permiso: retirado antes de "Comprobar", no se pide la lista y el archivo queda sin confirmar', async (t) => {
  const { guardar, listar } = almacen()
  let retirado = false
  const { cuantas } = await abrirNormal(t, { [SUBIR]: (_n, init) => { guardar(init); return sinRed() }, [LISTAR]: listar, [EXPEDIENTES]: () => retirado ? fallo(403)() : conPermiso() })
  await escribir('Texto privado')
  await adjuntar()
  await cuando(/No sabemos si se guardó/)
  const antes = cuantas(LISTAR)
  retirado = true
  await pulsar('Comprobar')
  await cuando(/Cerramos el informe|Informe guardado/)
  assert.match(texto(), /Cerramos el informe.*sin confirmar y podría estar guardado: el PDF con las fotos y el resumen\./)
  assert.doesNotMatch(texto(), /se guardó en el servidor/)
  assert.equal(cuantas(LISTAR), antes)
  sinBorrador()
})

test('permiso: si no se puede comprobar, un archivo incierto sigue incierto y no se habla de la lista', async (t) => {
  const { guardar } = almacen()
  let falla: null | (() => Response | Promise<Response>) = null
  const { cuantas } = await abrirNormal(t, { [SUBIR]: (n, init) => n === 1 ? sinRed() : guardar(init), [EXPEDIENTES]: () => falla?.() ?? conPermiso() })
  await escribir('Resumen')
  await adjuntar()
  await cuando(/No sabemos si se guardó/)
  const incierto = (motivo: RegExp) => {
    assert.match(revision(), motivo)
    assert.match(revision(), /Sin confirmar\..*No sabemos si se guardó/)
    assert.doesNotMatch(revision(), /[Nn]o aparece/)
    assert.ok(!hayBoton('Enviar otra vez'))
  }
  falla = sinRed
  await pulsar('Comprobar')
  await cuando(/para comprobar el permiso|podría quedar duplicado/)
  incierto(/No hay conexión para comprobar el permiso/)
  assert.equal(cuantas(LISTAR), 1)
  // Lo mismo si una lista anterior no lo tenía: al reenviar, la lista no se volvió a consultar.
  falla = null
  await pulsar('Comprobar')
  await cuando(/podría quedar duplicado/)
  falla = fallo(500)
  await pulsar('Enviar otra vez')
  await cuando(/No pudimos comprobar el permiso/)
  incierto(/No pudimos comprobar el permiso/)
  assert.equal(cuantas(LISTAR), 2)
  assert.equal(cuantas(SUBIR), 1)
  falla = null
  await pulsar('Comprobar')
  await cuando(/podría quedar duplicado/)
  await pulsar('Enviar otra vez')
  await cuando(/El servidor confirmó/)
})

for (const [caso, permitidas, envios] of [['al reenviar', 4, 1], ['al guardar', 9, 2]]) test(`permiso: retirado ${caso} con un archivo sin confirmar, se dice`, async (t) => {
  const { cuantas } = await abrirNormal(t, { [SUBIR]: (n) => n === 1 ? sinRed() : fallo(403)(), [EXPEDIENTES]: retirarTras(Number(permitidas)) })
  await escribir('Texto privado')
  await adjuntar()
  await cuando(/No sabemos si se guardó/)
  await pulsar('Comprobar')
  await cuando(/podría quedar duplicado/)
  await pulsar('Enviar otra vez')
  await cuando(/Cerramos el informe.*sin confirmar y podría estar guardado: el PDF con las fotos y el resumen\./)
  assert.equal(cuantas(SUBIR), envios)
  sinBorrador()
})

for (const [caso, ruta] of [['guardar', SUBIR], ['consultar la lista', LISTAR]]) {
  test(`permiso: con 403 al ${caso} se cierra y se borra todo`, async (t) => {
    const { cuantas } = await abrirNormal(t, { [ruta]: fallo(403) })
    await conPdf()
    await escribir('Texto privado')
    await adjuntar()
    await cuando(/Cerramos el informe/)
    assert.equal(cuantas(SUBIR), ruta === SUBIR ? 1 : 0)
    sinBorrador()
    assert.doesNotMatch(texto(), /se guardó|sin confirmar|detalle interno/)
  })
}

test('permiso: un 403 solo de la voz bloquea el dictado y se puede seguir', async (t) => {
  const { hablar } = microfono(t)
  const respuesta = Promise.withResolvers<Response>()
  const { cuantas } = await abrirNormal(t, { [VOZ]: fallo(403), [EXPEDIENTES]: (n) => n === 2 ? respuesta.promise : conPermiso(), [SUBIR]: (_n, init) => almacen().guardar(init) })
  await escribir('Escrito antes.')
  await dictar()
  hablar()
  await pulsar('Terminar dictado')
  assert.equal(cuantas(EXPEDIENTES), 2)
  // Mientras se comprueba, no se puede enviar.
  assert.match(revision(), /Comprobando el permiso/)
  assert.equal(boton('Adjuntar al perfil de Sol').getAttribute('aria-disabled'), 'true')
  await pulsar('Adjuntar al perfil de Sol')
  assert.ok(!hayBoton('Sí, adjuntar'))
  await act(async () => respuesta.resolve(conPermiso()))
  assert.match(texto(), /No tienes permiso para dictar/)
  assert.ok(!hayBoton('Dictar'))
  assert.equal(resumenEscrito(), 'Escrito antes.')
  await escribir('Escrito a mano.')
  await adjuntar()
  await cuando(/El servidor confirmó/)
})

test('permiso: un 403 al dictar con el permiso retirado cierra todo y apaga la cámara y el micrófono', async (t) => {
  const { apagados } = aparatos(t)
  const camara = navigator.mediaDevices.getUserMedia
  const { pista, hablar } = microfono(t)
  const voz = navigator.mediaDevices.getUserMedia
  Object.assign(navigator.mediaDevices, { getUserMedia: (pide: MediaStreamConstraints) => pide.video ? camara(pide) : voz(pide) })
  const { guardar } = almacen()
  await abrirNormal(t, { [VOZ]: fallo(403), [EXPEDIENTES]: retirarTras(4), [SUBIR]: (n, init) => n === 1 ? guardar(init) : fallo(503)() })
  // Un archivo ya guardado antes de seguir editando también se menciona al final.
  await conPdf()
  await escribir('Texto privado')
  await adjuntar()
  await cuando(/no está disponible ahora/)
  await pulsar('Seguir editando')
  await abrirCamara()
  await dictar()
  hablar()
  await pulsar('Terminar dictado')
  await cuando(/Cerramos el informe.*se guardó en el servidor: el PDF que elegiste\./)
  assert.ok(apagados())
  assert.equal(pista.detenida, true)
  sinBorrador()
})

test('permiso: si no se puede comprobar no se envía, se conserva el borrador y se puede reintentar', async (t) => {
  await t.test('al enviar', async (t) => {
    const { guardar } = almacen()
    const { cuantas } = await abrirNormal(t, { [SUBIR]: (_n, init) => guardar(init), [EXPEDIENTES]: (n) => n === 2 ? sinRed() : n === 3 ? fallo(500)() : conPermiso() })
    await escribir('Resumen')
    await adjuntar()
    await cuando(/No hay conexión para comprobar el permiso/)
    assert.equal(cuantas(LISTAR), 0)
    await pulsar('Reintentar')
    await cuando(/No pudimos comprobar el permiso/)
    assert.equal(cuantas(SUBIR), 0)
    assert.equal(resumenEscrito(), 'Resumen')
    await pulsar('Reintentar')
    await cuando(/El servidor confirmó/)
    assert.equal(cuantas(SUBIR), 1)
  })
  await t.test('al dictar', async (t) => {
    const { hablar } = microfono(t)
    await abrirNormal(t, { [VOZ]: fallo(403), [EXPEDIENTES]: (n) => n === 2 ? sinRed() : conPermiso() })
    await escribir('Resumen')
    await dictar()
    hablar()
    await pulsar('Terminar dictado')
    await cuando(/No hay conexión para comprobar el permiso/)
    await pulsar('Adjuntar al perfil de Sol')
    assert.ok(!hayBoton('Sí, adjuntar'))
    assert.equal(resumenEscrito(), 'Resumen')
    await pulsar('Reintentar')
    await revisar()
  })
})

// --- Salir ---
const volver = () => act(async () => Array.from(document.querySelectorAll('a')).find((a) => a.textContent === 'Volver al directorio')!.click())

test('salir: sin borrador vuelve directo y con borrador pregunta antes de borrarlo', async (t) => {
  const { router, ir } = await abrirNormal(t)
  const ruta = () => router.state.location.pathname
  await volver()
  assert.equal(ruta(), '/inclusion')
  await ir(SOL)
  await cuando(/Para qué se usa/)
  await conPdf()
  await escribir('Mi resumen')
  await volver()
  assert.equal(ruta(), SOL)
  assert.match(texto(), /¿Salir y borrar este informe\?/)
  assert.doesNotMatch(texto(), /podría guardarse igual/)
  assert.equal(document.activeElement?.textContent, '¿Salir y borrar este informe?')
  await pulsar('Seguir aquí')
  assert.doesNotMatch(texto(), /¿Salir/)
  assert.equal(document.activeElement?.textContent, 'Volver al directorio')
  assert.equal(resumenEscrito(), 'Mi resumen')
  assert.match(revision(), /informe\.pdf/)
  await volver()
  await pulsar('Salir y borrar')
  assert.equal(ruta(), '/inclusion')
  await ir(SOL)
  await cuando(/Todavía no hay nada/)
  assert.equal(resumenEscrito(), '')
})

test('salir: lo que está abierto sin usar también es un borrador, y cerrar sesión es inmediato', async (t) => {
  const { router } = await abrirNormal(t)
  await verPdf()
  await volver()
  assert.match(texto(), /¿Salir y borrar/)
  await pulsar('Cerrar sesión')
  assert.equal(router.state.location.pathname, '/login')
})

test('salir: durante un envío avisa que el archivo podría guardarse igual', async (t) => {
  const { guardar } = almacen()
  const pausa = Promise.withResolvers<void>()
  const { router, llamadas } = await abrirNormal(t, { [SUBIR]: async (_n, init) => { await pausa.promise; return guardar(init) } })
  await escribir('Resumen')
  await adjuntar()
  await cuando(/Enviando/)
  await volver()
  assert.equal(router.state.location.pathname, SOL)
  assert.match(texto(), /Hay un envío en curso.*podría guardarse igual/)
  // Si termina bien mientras se decide, ya no hay nada que borrar.
  await act(async () => pausa.resolve())
  await cuando(/El servidor confirmó/)
  assert.doesNotMatch(texto(), /¿Salir/)
  await volver()
  assert.equal(router.state.location.pathname, '/inclusion')
  assert.equal(llamadas.filter((l) => l.que === SUBIR).length, 1)
})

/** Abre un estudiante del modo de prueba, escribe un resumen y lo adjunta. */
async function simular(t: TestContext, final: string, alias: string) {
  const sesion = await entrar(t, 'inclusion@example.test')
  await sesion.ir(SOL.replace('0111', final))
  await esperar('abrir el informe', () => texto().includes(`Informe externo de ${alias}`) && texto().includes('Revisión'))
  await conPdf()
  await escribir('Resumen')
  await pulsar(`Adjuntar al perfil de ${alias}`)
  await esperar('revisar lo que se envía', () => hayBoton('Sí, adjuntar'))
  await verTodo()
  await pulsar('Sí, adjuntar')
}

test('modo de prueba: termina diciendo que es una simulación, y el fallo parcial se completa', async (t) => {
  await t.test('correcto', async (t) => {
    await simular(t, '0111', 'Sol')
    await cuando(/Simulación terminada.*No se guardó nada de verdad/)
    assert.doesNotMatch(texto(), /El servidor confirmó/)
  })
  await t.test('fallo parcial', async (t) => {
    await simular(t, '0122', 'Estrella')
    await cuando(/servicio de documentos no está disponible/)
    await pulsar('Enviar lo que falta')
    await cuando(/Simulación terminada/)
  })
})

/** Los casos de la tabla del README: qué se ve al enviar y qué botones llevan al final. */
const CASOS: [alias: string, final: string, aviso: RegExp, botones: string[]][] = [
  ['Colibrí', '0141', /No sabemos si se guardó/, ['Comprobar']],
  ['Bosque', '0151', /No sabemos si se guardó/, ['Comprobar', 'Enviar otra vez']],
  ['Cometa', '0152', /No sabemos si se guardó/, ['Comprobar', 'Comprobar']],
  ['Nube', '0101', /no está disponible ahora/, ['Enviar lo que falta']],
  ['Río', '0121', /Cerramos el informe.*Modo de prueba: nada se guardó de verdad/, []],
  ['Faro', '0154', /Cerramos el informe.*se guardó en el servidor: el PDF que elegiste/, []],
  ['Luna', '0113', /no aceptó este archivo/, []],
  ['Mar', '0112', /pesa demasiado/, []],
]
for (const [alias, final, aviso, botones] of CASOS) {
  test(`modo de prueba: ${alias} imita su caso del README`, async (t) => {
    await simular(t, final, alias)
    await cuando(aviso)
    for (const [i, nombre] of botones.entries()) {
      await esperar(nombre, () => hayBoton(nombre))
      if (alias === 'Cometa' && i === 1) await cuando(/No pudimos comprobar la lista/)
      await pulsar(nombre)
    }
    if (botones.length === 0) return
    // Si el primero quedó sin respuesta, el segundo no se envió: falta completarlo.
    await esperar('un resultado', () => hayBoton('Enviar lo que falta') || /Simulación terminada/.test(texto()))
    if (hayBoton('Enviar lo que falta')) await pulsar('Enviar lo que falta')
    await cuando(/Simulación terminada/)
  })
}

test('el historial y el informe de Sol se abren desde su tarjeta, cada uno con su título', async (t) => {
  const { router, ir } = await entrar(t, 'inclusion@example.test')
  for (const [enlace, ruta, titulo] of [['Ver historial de Sol', 'historial', 'Historial ABC · Ohana'], ['Agregar informe de Sol', 'informe', 'Informe externo · Ohana']]) {
    await ir('/inclusion')
    await esperar('ver el directorio', () => document.querySelector(`[aria-label="${enlace}"]`))
    await act(async () => document.querySelector<HTMLAnchorElement>(`[aria-label="${enlace}"]`)!.click())
    assert.equal(router.state.location.pathname, SOL.replace('informe', ruta))
    assert.equal(document.title, titulo)
  }
})

test('modo de prueba: Duna no tiene permiso y el informe no se abre', async (t) => {
  const { ir } = await entrar(t, 'inclusion@example.test')
  await ir(SOL.replace('0111', '0153'))
  await cuando(/no tiene permiso para el historial/)
  assert.ok(!document.querySelector('.informe'))
})
