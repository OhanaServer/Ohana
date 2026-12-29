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
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
})
after(async () => {
  await vite.close()
  await ventana.happyDOM.close()
})
const { App } = await vite.ssrLoadModule('/src/App.tsx')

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
const revision = () => document.querySelector('.informe-revision')!.textContent!

for (const [caso, contenido, mensaje] of [
  ['otro archivo con nombre .pdf', ['<html>hola</html>'], 'no es un PDF'],
  ['un archivo vacío', [], 'está vacío'],
  ['un PDF de más de 10 MB', ['%PDF-1.7\n', new Uint8Array(10 * MB)], 'pesa más de 10 MB'],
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
  await elegirPdf(['%PDF-1.7\n'])
  await esperar('ver el PDF elegido', () => texto().includes('Usar este PDF'))
  assert.match(revision(), /Todavía no hay nada/)
  await pulsar('Descartar')
  assert.doesNotMatch(texto(), /informe\.pdf/)
  await elegirPdf(['%PDF-1.7\n'])
  await esperar('ver el PDF elegido', () => texto().includes('Usar este PDF'))
  await pulsar('Usar este PDF')
  assert.match(revision(), /informe\.pdf/)
  await pulsar('Quitar el PDF')
  assert.doesNotMatch(texto(), /informe\.pdf/)
})

test('el borrador de un estudiante no pasa a otro', async (t) => {
  const { ir } = await abrirInforme(t)
  await elegirPdf(['%PDF-1.7\n'])
  await esperar('ver el PDF elegido', () => texto().includes('Usar este PDF'))
  await pulsar('Usar este PDF')
  await ir(SOL.replace('0111', '0112'))
  await esperar('abrir otro informe', () => /Informe externo de (?!Sol)/.test(texto()) && texto().includes('Revisión'))
  assert.doesNotMatch(texto(), /informe\.pdf/)
})
