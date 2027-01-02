// Importar estudiantes (OH-46). Todos los archivos y datos son ficticios.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
const opcionesVite = {
  configFile: false as const, logLevel: 'error' as const,
  server: { middlewareMode: true, hmr: false as const, ws: false as const, watch: null }, optimizeDeps: { noDiscovery: true },
}
// El modo de prueba usa los archivos de ejemplo. El normal se conecta a un servidor falso, controlado por cada prueba.
const vitePrueba = await createServer({ ...opcionesVite, mode: 'prueba' })
const viteNormal = await createServer(opcionesVite)
after(async () => {
  await Promise.all([vitePrueba.close(), viteNormal.close()])
  await ventana.happyDOM.close()
})
const { App: AppPrueba } = await vitePrueba.ssrLoadModule('/src/App.tsx')
const { App: AppNormal } = await viteNormal.ssrLoadModule('/src/App.tsx')

const MB = 1024 * 1024
const RUTA = '/inclusion/importar'
const texto = () => document.body.textContent!
const zona = () => document.querySelector('.importar')!.textContent!
const buscar = (nombre: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.startsWith(nombre))
function boton(nombre: string) {
  const b = buscar(nombre)
  assert.ok(b, `Falta el botón ${nombre}\n${texto()}`)
  return b
}
const pulsar = (nombre: string) => act(async () => boton(nombre).click())
async function esperar(que: string | RegExp) {
  const listo = () => typeof que === 'string' ? texto().includes(que) : que.test(texto())
  for (let i = 0; i < 250; i++) {
    if (listo()) return
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  }
  assert.fail(`No apareció: ${que}\n${texto()}`)
}
async function elegir(contenido: BlobPart[], nombre = 'lista-ficticia.csv') {
  const entrada = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(entrada, 'files', { value: [new File(contenido, nombre)], configurable: true })
  await act(async () => { entrada.dispatchEvent(new window.Event('change', { bubbles: true })) })
}
const ejemplo = (nombre: string) => elegir([readFileSync(new URL(`importar/${nombre}`, import.meta.url))], nombre)
/** CSV cuya primera clave elige el caso del modo de prueba. */
const caso = (clave: string) => elegir([`claveExterna,alias,edad,cursoNombre\n${clave},Nogal,6,Primero EGB\n`])

async function entrar(t: TestContext, Programa: unknown, correo = 'inclusion@example.test', ruta = RUTA) {
  const router = createMemoryRouter([{ path: '*', Component: Programa as never }], { initialEntries: ['/login'] })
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
  await esperar('Cerrar sesión')
  await act(async () => router.navigate(ruta))
  return router
}

type Peticion = { ruta: string; clave: string | null; cuerpo: string }
type Respuesta = Response | Error | Promise<Response>
const json = (datos: unknown, status = 200) => Response.json(datos, { status })
const fallo = (status: number) => json({ code: 'X', message: 'detalle interno', traceId: 'x' }, status)
type ErrorFila = { fila: number; campo: string; codigo: string; mensaje: string }
const errorEn = (fila: number, campo = 'edad', codigo = 'EDAD_INVALIDA', mensaje = `Mensaje de ${campo}`): ErrorFila => ({ fila, campo, codigo, mensaje })
const registrada = (fila: number) => errorEn(fila, 'claveExterna', 'YA_REGISTRADA', 'La clave externa ya existe en esta institución.')
function vista(validas: number, errores: ErrorFila[] = [], extra = {}) {
  const invalidas = new Set(errores.map((e) => e.fila)).size
  return json({ totalFilas: validas + invalidas, validas, invalidas, duplicadasEnArchivo: 0, yaRegistradas: 0, errores, ...extra })
}
const hecho = (n: number) => json({ importId: crypto.randomUUID(), reintento: false, aceptados: n, yaRegistrados: 0 }, 201)
const repetido = (n: number) => json({ importId: crypto.randomUUID(), reintento: true, aceptados: 0, yaRegistrados: n }, 201)
const PERDIDA = new TypeError('Failed to fetch')

/** Servidor falso. Cada petición a /importaciones toma la siguiente respuesta; si no queda ninguna, la prueba falla. */
async function abrir(t: TestContext, ...respuestas: Respuesta[]) {
  const pedidas: Peticion[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, opciones: RequestInit) => {
    const ruta = url.replace('/api/v1/', '')
    if (ruta === 'auth/institucional') return json({ id: crypto.randomUUID(), rol: 'DECE_INCLUSION', token: 'ficticio', vence: new Date(Date.now() + 3_600_000).toISOString() })
    if (ruta === 'cursos') return json({ cursos: [] })
    if (ruta === 'estudiantes') return json({ estudiantes: [] })
    if (ruta === 'auth/logout') return new Response(null, { status: 204 })
    pedidas.push({ ruta: ruta.split('/').at(-1)!, clave: new Headers(opciones.headers).get('Idempotency-Key'), cuerpo: String(opciones.body) })
    const r = respuestas.shift()
    assert.ok(r, `Petición inesperada: ${ruta}`)
    if (r instanceof Error) throw r
    return r
  })
  const router = await entrar(t, AppNormal)
  return { router, pedidas, confirmadas: () => pedidas.filter((p) => p.ruta === 'confirmar') }
}
/** Elige un archivo con n filas listas y pulsa importar. */
async function importar(n = 2) {
  await elegir(['contenido ficticio'])
  await esperar('Importar ' + n)
  await pulsar('Importar ' + n)
}

// --- Acceso ---

test('el directorio enlaza a la importación y otro rol no la abre', async (t) => {
  const router = await entrar(t, AppPrueba, 'inclusion@example.test', '/inclusion')
  await act(async () => Array.from(document.querySelectorAll('a')).find((a) => a.textContent === 'Importar estudiantes')!.click())
  assert.equal(router.state.location.pathname, RUTA)
  assert.equal(document.title, 'Importar estudiantes · Ohana')
  assert.equal(document.activeElement?.tagName, 'H1')
  for (const t of ['claveExterna', 'alias', 'edad', 'cursoNombre', 'familiaId', 'opcional', 'no nombres reales', 'CSV UTF-8', '5 MB']) assert.ok(zona().includes(t), t)
  await pulsar('Cerrar sesión')
  await act(async () => router.navigate(RUTA))
  assert.equal(router.state.location.pathname, '/login')
})

for (const correo of ['docente@example.test', 'familia@example.test']) {
  test(`${correo} no puede importar`, async (t) => {
    const router = await entrar(t, AppPrueba, correo)
    assert.notEqual(router.state.location.pathname, RUTA)
    assert.equal(document.querySelector('input[type=file]'), null)
  })
}

// --- Criterio 1: vista previa ---

test('la vista previa distingue filas, errores y cantidades, y cancelar no importa', async (t) => {
  const { pedidas } = await abrir(t, vista(6, [
    errorEn(9, 'edad'), errorEn(3, 'alias'), errorEn(3, 'cursoNombre'), errorEn(4, 'claveExterna', 'DUPLICADA_EN_ARCHIVO'), registrada(5),
  ], { duplicadasEnArchivo: 1, yaRegistradas: 1 }))
  await elegir(['contenido ficticio'])
  await esperar('Filas con error')
  assert.deepEqual(Array.from(document.querySelectorAll('.importar-conteos div'), (d) => d.textContent), ['Filas en total10', 'Listas6', 'Con error4'])
  assert.match(zona(), /hay 1 fila con la clave repetida en el archivo y 1 fila de estudiantes ya registrados/)
  const filas = Array.from(document.querySelectorAll('.importar-errores > li'), (li) => li.textContent)
  assert.equal(filas.length, 4)
  assert.equal(filas[0], 'Fila 3alias: Mensaje de aliascursoNombre: Mensaje de cursoNombre')
  assert.match(filas[3]!, /^Fila 9/)
  assert.equal(document.querySelector('.importar-anuncio')!.textContent, 'Vista previa lista: 10 filas, 6 listas y 4 con error.')
  assert.ok(!buscar('Importar '))
  assert.match(zona(), /Corrige o quita estas filas y elígelo otra vez/)
  await pulsar('Cancelar')
  assert.doesNotMatch(zona(), /Fila 3|lista-ficticia/)
  assert.equal(document.activeElement, boton('Elegir archivo'))
  assert.deepEqual(pedidas.map((p) => p.ruta), ['vista-previa'])
})

test('cancelar una vista previa sin errores tampoco importa, y se puede salir sin pregunta', async (t) => {
  const { router, pedidas } = await abrir(t, vista(2), vista(2))
  await elegir(['uno'])
  await esperar('Importar 2 estudiantes')
  await pulsar('Cancelar')
  await elegir(['uno'])
  await esperar('Importar 2 estudiantes')
  await act(async () => Array.from(document.querySelectorAll('a')).find((a) => a.textContent === 'Volver al directorio')!.click())
  assert.equal(router.state.location.pathname, '/inclusion')
  assert.ok(pedidas.every((p) => p.ruta === 'vista-previa'))
})

test('con muchas filas con error se muestran de 50 en 50 y el foco pasa a la primera nueva', async (t) => {
  await abrir(t, vista(0, Array.from({ length: 120 }, (_, i) => errorEn(i + 2))))
  await elegir(['x'])
  await esperar('Se muestran 50 de 120 filas')
  const filas = () => document.querySelectorAll('.importar-errores > li')
  assert.equal(filas().length, 50)
  await pulsar('Ver 50 más')
  assert.equal(filas().length, 100)
  assert.equal(document.activeElement, filas()[50])
  await pulsar('Ver 20 más')
  assert.equal(filas().length, 120)
  assert.equal(document.activeElement, filas()[100])
  assert.ok(!buscar('Ver '))
})

test('un archivo solo con títulos no tiene estudiantes y no se puede importar', async (t) => {
  await abrir(t, vista(0))
  await elegir(['x'])
  await esperar('no hay estudiantes para importar')
  assert.ok(!buscar('Importar '))
})

test('si todos ya están registrados lo dice, sin culpar al archivo', async (t) => {
  await abrir(t, vista(0, [registrada(2), registrada(3)], { yaRegistradas: 2 }))
  await elegir(['x'])
  await esperar('No hay nada nuevo que importar')
  assert.match(zona(), /Ya registradas2/)
  assert.doesNotMatch(zona(), /con error|Corrige/i)
  assert.ok(!buscar('Importar '))
})

test('si solo algunos ya están registrados, no dice que no hay nada nuevo', async (t) => {
  await abrir(t, vista(3, [registrada(2)], { yaRegistradas: 1 }))
  await elegir(['x'])
  await esperar('Filas con error')
  assert.doesNotMatch(zona(), /nada nuevo/)
  assert.ok(!buscar('Importar '))
})

for (const [nombre, datos] of [
  ['los totales no suman', { totalFilas: 9 }],
  ['las inválidas no coinciden con las filas con error', { invalidas: 2, totalFilas: 4 }],
  ['falta una cantidad', { validas: undefined }],
] as const) {
  test(`una vista previa donde ${nombre} no se muestra`, async (t) => {
    await abrir(t, vista(2, [errorEn(3), errorEn(3, 'alias')], datos))
    await elegir(['x'])
    await esperar('Ohana tuvo un problema')
    assert.ok(!buscar('Importar '))
  })
}

for (const [nombre, contenido, archivo, mensaje] of [
  ['otro tipo de archivo', ['x'], 'lista.pdf', 'no es .csv ni .xlsx'],
  ['un archivo vacío', [], 'lista.csv', 'está vacío'],
  ['más de 5 MB', [new Uint8Array(5 * MB + 1)], 'lista.xlsx', 'pesa más de 5 MB'],
] as [string, BlobPart[], string, string][]) {
  test(`${nombre} se rechaza sin enviarlo`, async (t) => {
    const { pedidas } = await abrir(t)
    await elegir(contenido, archivo)
    await esperar(mensaje)
    assert.equal(pedidas.length, 0)
  })
}

test('un .xlsx de 5 MB exactos se envía completo', async (t) => {
  const { pedidas } = await abrir(t, vista(1))
  const bytes = new Uint8Array(5 * MB).fill(7)
  await elegir([bytes], 'LISTA.XLSX')
  await esperar('Importar 1 estudiante')
  const { formato, contenidoBase64 } = JSON.parse(pedidas[0].cuerpo)
  assert.equal(formato, 'XLSX')
  assert.ok(Buffer.from(contenidoBase64, 'base64').equals(bytes))
})

for (const [nombre, respuesta, mensaje, reintenta] of [
  ['400', fallo(400), 'no pudo leer este archivo', false],
  ['413', fallo(413), 'es muy grande', false],
  ['403', fallo(403), 'no tiene permiso para importar', false],
  ['500', fallo(500), 'Ohana tuvo un problema', true],
  ['sin conexión', PERDIDA, 'No hay conexión con Ohana', true],
] as [string, Respuesta, string, boolean][]) {
  test(`vista previa con ${nombre}: mensaje propio`, async (t) => {
    const { pedidas } = await abrir(t, respuesta, vista(2))
    await elegir(['x'])
    await esperar(mensaje)
    assert.doesNotMatch(zona(), /detalle interno|No sabemos/)
    assert.equal(Boolean(buscar('Reintentar la vista previa')), reintenta)
    assert.equal(pedidas.length, 1)
    if (!reintenta) return
    await pulsar('Reintentar la vista previa')
    await esperar('Importar 2')
    assert.equal(pedidas[1].cuerpo, pedidas[0].cuerpo)
  })
}

test('401 en la vista previa: vuelve a iniciar sesión y borra el archivo', async (t) => {
  const { router } = await abrir(t, fallo(401))
  await elegir(['x'])
  await esperar('Tu sesión terminó')
  assert.equal(router.state.location.pathname, '/login')
  assert.doesNotMatch(texto(), /lista-ficticia/)
})

test('la respuesta tardía de un archivo anterior no aparece', async (t) => {
  const lenta = Promise.withResolvers<Response>()
  const { pedidas } = await abrir(t, lenta.promise, vista(3))
  await elegir(['primero'], 'primero.csv')
  await esperar('Revisando el archivo…')
  await elegir(['segundo'], 'segundo.csv')
  await esperar('Importar 3 estudiantes')
  await act(async () => lenta.resolve(vista(99)))
  assert.match(zona(), /Importar 3 estudiantes/)
  assert.doesNotMatch(zona(), /99|primero\.csv/)
  assert.notEqual(pedidas[0].cuerpo, pedidas[1].cuerpo)
})

test('la respuesta tardía de un archivo cancelado no aparece', async (t) => {
  const lenta = Promise.withResolvers<Response>()
  await abrir(t, lenta.promise)
  await elegir(['x'])
  await esperar('Revisando el archivo…')
  await pulsar('Cancelar')
  await act(async () => lenta.resolve(vista(99)))
  assert.doesNotMatch(zona(), /99/)
  assert.ok(buscar('Elegir archivo'))
})

// --- Criterio 2: importar sin duplicar ---

test('importar envía los mismos bytes una sola vez y el resumen coincide', async (t) => {
  const lenta = Promise.withResolvers<Response>()
  const { router, confirmadas, pedidas } = await abrir(t, vista(2), lenta.promise)
  await importar()
  assert.equal(boton('Importando…').getAttribute('aria-disabled'), 'true')
  assert.equal(boton('Elegir otro archivo').getAttribute('aria-disabled'), 'true')
  assert.ok(!buscar('Cancelar'))
  boton('Importando…').focus()
  await pulsar('Importando…')
  await act(async () => lenta.resolve(hecho(2)))
  await esperar('Se importaron 2 estudiantes.')
  assert.equal(document.activeElement?.textContent, 'Importación completa')
  assert.equal(confirmadas().length, 1)
  assert.equal(confirmadas()[0].cuerpo, pedidas[0].cuerpo)
  assert.match(confirmadas()[0].clave!, /^[\w.:-]{8,128}$/)
  assert.doesNotMatch(texto(), /lista-ficticia/)
  await act(async () => Array.from(document.querySelectorAll('a')).find((a) => a.textContent === 'Ver el directorio')!.click())
  assert.equal(router.state.location.pathname, '/inclusion')
})

for (const [nombre, perdida, aviso] of [
  ['una respuesta perdida', PERDIDA, 'No llegó la respuesta del servidor'],
  ['un 500', fallo(500), 'El servidor tuvo un problema al importar'],
  ['un 503', fallo(503), 'El servidor tuvo un problema al importar'],
  ['una respuesta que no se entiende', json({ ok: true }, 201), 'El servidor tuvo un problema al importar'],
] as [string, Respuesta, string][]) {
  test(`${nombre} seguida de un reintento: misma clave, mismos bytes y cantidad real`, async (t) => {
    const { confirmadas } = await abrir(t, vista(2), perdida, repetido(2))
    await importar()
    await esperar(aviso)
    assert.match(zona(), /No sabemos si los estudiantes se importaron/)
    await act(async () => { await new Promise((r) => setTimeout(r, 1000)) })
    assert.equal(confirmadas().length, 1, 'nada se reintenta solo')
    // La clave y el archivo se conservan: no se pueden descartar.
    assert.ok(!buscar('Cancelar'))
    assert.equal(boton('Elegir otro archivo').getAttribute('aria-disabled'), 'true')
    await pulsar('Comprobar y reintentar')
    await esperar('Se importaron 2 estudiantes.')
    assert.match(zona(), /No se duplicó ninguno/)
    assert.doesNotMatch(zona(), /\b0\b/)
    const [a, b] = confirmadas()
    assert.equal(b.clave, a.clave)
    assert.equal(b.cuerpo, a.cuerpo)
  })
}

test('si el primer envío no llegó, el reintento importa con la misma clave', async (t) => {
  const { confirmadas } = await abrir(t, vista(1), PERDIDA, PERDIDA, hecho(1))
  await importar(1)
  await esperar('Comprobar y reintentar')
  await pulsar('Comprobar y reintentar')
  await esperar('Comprobar y reintentar')
  await pulsar('Comprobar y reintentar')
  await esperar('Se importó 1 estudiante.')
  assert.equal(new Set(confirmadas().map((p) => p.clave)).size, 1)
})

test('otro archivo, o el mismo elegido otra vez, usa otra clave', async (t) => {
  const { confirmadas } = await abrir(t, vista(2), hecho(2), vista(2), hecho(2))
  await importar()
  await esperar('Se importaron')
  await importar()
  await esperar('Se importaron')
  const [a, b] = confirmadas()
  assert.notEqual(a.clave, b.clave)
})

for (const estado of [409, 422]) {
  test(`${estado} al importar: no dice que se importó y pide otra vista previa`, async (t) => {
    const { confirmadas } = await abrir(t, vista(2), fallo(estado), vista(0, [registrada(2), registrada(3)], { yaRegistradas: 2 }))
    await importar()
    await esperar('Algo cambió en el servidor')
    assert.doesNotMatch(zona(), /Se import|Importación completa|No sabemos/)
    assert.ok(!buscar('Importar ') && !buscar('Comprobar'))
    await pulsar('Pedir nueva vista previa')
    await esperar('No hay nada nuevo que importar')
    assert.equal(confirmadas().length, 1)
  })

  test(`${estado} después de un intento incierto: sigue sin saberse y conserva la clave`, async (t) => {
    const { confirmadas } = await abrir(t, vista(2), PERDIDA, fallo(estado), PERDIDA, vista(2), repetido(2))
    await importar()
    await esperar('Comprobar y reintentar')
    await pulsar('Comprobar y reintentar')
    await esperar('Algo cambió en el servidor')
    assert.match(zona(), /No sabemos si el intento anterior se importó/)
    assert.doesNotMatch(zona(), /No se importó/)
    await pulsar('Pedir nueva vista previa')
    await esperar('No hay conexión con Ohana')
    assert.match(zona(), /No sabemos si el intento anterior se importó/)
    await pulsar('Reintentar la vista previa')
    await esperar('Un intento anterior quedó sin respuesta')
    await pulsar('Importar 2')
    await esperar('Se importaron 2 estudiantes.')
    assert.equal(new Set(confirmadas().map((p) => p.clave)).size, 1)
  })
}

for (const [estado, mensaje] of [[400, 'no pudo leer'], [403, 'no tiene permiso'], [413, 'es muy grande']] as const) {
  test(`${estado} al importar: mensaje propio y no se importó`, async (t) => {
    await abrir(t, vista(2), fallo(estado))
    await importar()
    await esperar(mensaje)
    assert.match(zona(), /No se importó ningún estudiante/)
    assert.ok(!buscar('Comprobar'))
  })

  test(`${estado} después de un intento incierto: no afirma que no se importó`, async (t) => {
    await abrir(t, vista(2), PERDIDA, fallo(estado), repetido(2))
    await importar()
    await esperar('Comprobar y reintentar')
    await pulsar('Comprobar y reintentar')
    await esperar(/uno? .*anterior quedó sin respuesta/)
    assert.doesNotMatch(zona(), /No se importó/)
    await pulsar('Comprobar y reintentar')
    await esperar('Se importaron 2 estudiantes.')
  })
}

test('401 al importar: termina la sesión y no queda nada', async (t) => {
  const { router } = await abrir(t, vista(2), fallo(401))
  await importar()
  await esperar('Tu sesión terminó')
  assert.equal(router.state.location.pathname, '/login')
  assert.doesNotMatch(texto(), /lista-ficticia/)
})

test('sin red no se envía y se puede afirmar', async (t) => {
  const { confirmadas } = await abrir(t, vista(2), hecho(2))
  await elegir(['x'])
  await esperar('Importar 2')
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  t.after(() => Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }))
  await pulsar('Importar 2')
  await esperar('no se envió nada')
  assert.doesNotMatch(zona(), /No sabemos/)
  assert.equal(confirmadas().length, 0)
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  await pulsar('Importar 2')
  await esperar('Se importaron 2')
})

// --- Salir y privacidad ---

const volver = () => act(async () => {
  const enlace = Array.from(document.querySelectorAll('a')).find((a) => a.textContent === 'Volver al directorio')!
  enlace.focus()
  enlace.click()
})
/** true: el navegador preguntaría antes de recargar. */
const preguntaAlRecargar = () => !window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }))

test('la pregunta al salir aparece mientras se importa y si no se sabe, y desaparece al saberlo', async (t) => {
  const lenta = Promise.withResolvers<Response>()
  const { router } = await abrir(t, vista(2), lenta.promise, repetido(2))
  await elegir(['x'])
  await esperar('Importar 2')
  assert.ok(!preguntaAlRecargar())
  await pulsar('Importar 2')
  assert.ok(preguntaAlRecargar())
  await volver()
  assert.match(zona(), /¿Salir de la importación\?Se está importando/)
  assert.equal(document.activeElement?.textContent, '¿Salir de la importación?')
  await act(async () => lenta.reject(PERDIDA))
  await esperar('¿Salir de la importación?No sabemos')
  await pulsar('Seguir aquí')
  assert.equal(router.state.location.pathname, RUTA)
  assert.equal(document.activeElement?.textContent, 'Volver al directorio')
  await pulsar('Comprobar y reintentar')
  await esperar('Se importaron 2')
  assert.ok(!preguntaAlRecargar())
  await volver()
  assert.equal(router.state.location.pathname, '/inclusion')
})

test('al confirmar la salida se borra todo, y al volver la pantalla empieza vacía', async (t) => {
  const { router } = await abrir(t, vista(2), PERDIDA)
  await importar()
  await esperar('Comprobar y reintentar')
  await volver()
  await pulsar('Salir')
  assert.equal(router.state.location.pathname, '/inclusion')
  await act(async () => router.navigate(RUTA))
  assert.ok(buscar('Elegir archivo'))
  assert.doesNotMatch(zona(), /lista-ficticia|No sabemos/)
})

test('cerrar sesión durante una importación no muestra su respuesta después', async (t) => {
  const lenta = Promise.withResolvers<Response>()
  const { router } = await abrir(t, vista(2), lenta.promise)
  await importar()
  await pulsar('Cerrar sesión')
  await act(async () => lenta.resolve(hecho(2)))
  assert.equal(router.state.location.pathname, '/login')
  assert.doesNotMatch(texto(), /Se importaron|lista-ficticia/)
})

test('ni el archivo ni los estudiantes llegan a la consola ni al almacenamiento', async (t) => {
  const escrito: unknown[] = []
  for (const metodo of ['log', 'info', 'warn', 'error', 'debug'] as const) t.mock.method(console, metodo, (...datos: unknown[]) => { escrito.push(...datos) })
  await entrar(t, AppPrueba)
  await ejemplo('con-errores.csv')
  await esperar('Filas con error')
  await ejemplo('sin-columnas.csv')
  await esperar('no pudo leer')
  await caso('PRUEBA-ERROR-500')
  await esperar('Importar 1')
  await pulsar('Importar 1')
  await esperar('Comprobar y reintentar')
  const todo = escrito.map(String).join('\n') + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })
  assert.doesNotMatch(todo, /\.csv|EST-|Azucena|Nogal|PRUEBA/)
})

// --- Modo de prueba: archivos de ejemplo del README ---

test('modo de prueba: los archivos de ejemplo muestran cada vista previa', async (t) => {
  await entrar(t, AppPrueba)
  for (const [archivo, mensaje] of [
    ['con-errores.csv', '4 filas, 1 lista y 3 con error'], ['solo-titulos.csv', 'no hay estudiantes'], ['ya-registrados.csv', 'nada nuevo'],
    ['sin-columnas.csv', 'no pudo leer'], ['muchos-errores.csv', 'Se muestran 50 de 120'],
  ]) {
    await ejemplo(archivo)
    await esperar(mensaje)
  }
})

test('modo de prueba: los importados aparecen en el directorio y el mismo archivo no los duplica', async (t) => {
  const router = await entrar(t, AppPrueba)
  await ejemplo('validos.csv')
  await esperar('Importar 3')
  await pulsar('Importar 3')
  await esperar('Se importaron 3 estudiantes.')
  await ejemplo('validos.csv')
  await esperar('nada nuevo')
  await act(async () => router.navigate('/inclusion'))
  await esperar('Jazmín')
  assert.equal(texto().split('Ceibo').length, 2)
})

test('modo de prueba: respuesta perdida, reintento y una sola copia en el directorio', async (t) => {
  const router = await entrar(t, AppPrueba)
  await ejemplo('sin-respuesta.csv')
  await esperar('Importar 2')
  await pulsar('Importar 2')
  await esperar('No llegó la respuesta')
  await pulsar('Comprobar y reintentar')
  await esperar('Se importaron 2 estudiantes.')
  await act(async () => router.navigate('/inclusion'))
  await esperar('Orquídea')
  assert.equal(texto().split('Orquídea').length, 2)
})

test('modo de prueba: un .xlsx da una respuesta fija', async (t) => {
  await entrar(t, AppPrueba)
  await elegir(['cualquier contenido'], 'lista.xlsx')
  await esperar('Importar 3 estudiantes')
})

for (const [clave, mensaje] of [
  ['PRUEBA-PREVIA-403', 'no tiene permiso'], ['PRUEBA-PREVIA-413', 'es muy grande'], ['PRUEBA-PREVIA-500', 'Ohana tuvo un problema'],
  ['PRUEBA-PREVIA-RED', 'No hay conexión'], ['PRUEBA-PREVIA-401', 'Tu sesión terminó'],
]) {
  test(`modo de prueba: ${clave}`, async (t) => {
    await entrar(t, AppPrueba)
    await caso(clave)
    await esperar(mensaje)
  })
}

for (const [clave, mensaje, despues, final] of [
  ['PRUEBA-IMPORTAR-400', 'no pudo leer'], ['PRUEBA-IMPORTAR-403', 'no tiene permiso'], ['PRUEBA-IMPORTAR-413', 'es muy grande'], ['PRUEBA-IMPORTAR-401', 'Tu sesión terminó'],
  ['PRUEBA-SIN-GUARDAR', 'No llegó la respuesta', 'Comprobar y reintentar', 'Se importó 1 estudiante.'],
  ['PRUEBA-YA-IMPORTADO', 'Algo cambió', 'Pedir nueva vista previa', 'nada nuevo'],
  ['PRUEBA-CURSO-BORRADO', 'Algo cambió', 'Pedir nueva vista previa', 'El curso o grado no existe'],
]) {
  test(`modo de prueba: ${clave}`, async (t) => {
    await entrar(t, AppPrueba)
    await caso(clave)
    await esperar('Importar 1')
    await pulsar('Importar 1')
    await esperar(mensaje)
    if (!despues) return
    await pulsar(despues)
    await esperar(final!)
  })
}
