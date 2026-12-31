// OH-19: historial ABC, reporte PDF y borrador DIAC. Se corren con: npm test
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createServer } from 'vite'

// Un equipo con otra zona horaria debe mostrar igual la hora de Ecuador.
process.env.TZ = 'Asia/Tokyo'
const ventana = new Window({ url: 'http://localhost/' })
Object.assign(globalThis, {
  window: ventana, document: ventana.document, history: ventana.history, FormData: ventana.FormData, HTMLElement: ventana.HTMLElement,
  localStorage: ventana.localStorage, sessionStorage: ventana.sessionStorage,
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

const SOL = { id: 's1', alias: 'Sol', cursoId: 'c1', cursoNombre: 'Inicial 2' }
const MAR = { ...SOL, id: 's2', alias: 'Mar' }
const ADOLESCENTE = { id: 's3', alias: 'Trueno', cursoId: 'c2', cursoNombre: 'Octavo EGB' }
const API = '/api/v1/ninos/s1/'
const fallo = (status: number) => () => Response.json({ code: 'X', message: 'detalle interno' }, { status })
const sinRed = () => Promise.reject(new TypeError('Sin red'))

/** El episodio 0 es el más reciente: 18 de diciembre de 2026 a las 23:30 en Ecuador, que en UTC ya es el 19. */
const episodio = (n: number, datos: object = {}, perfilId = 's1') => ({
  perfilId, id: `${perfilId}-e${n}`, antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA',
  momento: new Date(Date.parse('2026-12-19T04:30:00.000Z') - n * 86_400_000).toISOString(),
  tecnica: 'CIRCULO', video: '/api/v1/videos/circulo.mp4', efectividad: 'SI', valoradaEn: null, ...datos,
})
type Episodio = ReturnType<typeof episodio>
const varios = (cantidad: number) => Array.from({ length: cantidad }, (_, i) => episodio(i))
const pagina = (lista: Episodio[], url: string) => {
  const { searchParams } = new URL(url, 'http://localhost')
  const limite = Number(searchParams.get('limite'))
  const desde = Number(searchParams.get('desde'))
  assert.ok(limite >= 1 && limite <= 100)
  return Response.json({ episodios: lista.slice(desde, desde + limite), limite, desde, aviso: {} })
}
const conteos = (lista: Episodio[], extra = 0) => {
  const de = (e: string | null) => lista.filter((x) => x.efectividad === e).length
  return Response.json({ total: lista.length + extra, si: de('SI'), parcial: de('PARCIAL'), no: de('NO'), sinValoracion: de(null) })
}

type Llamada = { que: string; url: string; init: RequestInit }
type AMedida = Record<string, (n: number, url: string, init: RequestInit) => Response | Promise<Response>>

/** Entra como Inclusión y elige a Sol en el directorio. La clave de `aMedida` es el método y la ruta sin parámetros. */
async function abrir(t: TestContext, episodios: Episodio[] = [], aMedida: AMedida = {}, rol = 'DECE_INCLUSION') {
  const llamadas: Llamada[] = []
  const consola = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => t.mock.method(console, m, () => {}))
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const que = `${init.method ?? 'GET'} ${url.split('?')[0]}`
    llamadas.push({ que, url, init })
    if (aMedida[que]) return aMedida[que](llamadas.filter((l) => l.que === que).length, url, init)
    if (que.endsWith('/auth/institucional')) {
      return Response.json({ id: 'a1', rol, token: 'ficticio', vence: new Date(Date.now() + 60000).toISOString() })
    }
    if (que.endsWith('/auth/logout')) return new Response(null, { status: 204 })
    if (que.endsWith('/cursos')) return Response.json({ cursos: [{ id: 'c1', nombre: 'Inicial 2', age_segment: 'INFANTIL' }, { id: 'c2', nombre: 'Octavo EGB', age_segment: 'ADOLESCENTE' }] })
    if (que.endsWith('/estudiantes')) return Response.json({ estudiantes: [SOL, MAR, ADOLESCENTE] })
    if (que === `GET ${API}historial`) return pagina(episodios, url)
    if (que.endsWith('/historial')) return pagina([], url)
    if (que === `GET ${API}reporte-basico`) return conteos(episodios)
    if (que.endsWith('/reporte-basico')) return conteos([])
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
  await entrar()
  const ir = async (id: string) => act(async () => router.navigate(`/inclusion/estudiantes/${id}/historial`))
  if (rol === 'DECE_INCLUSION') await act(async () => document.querySelector<HTMLElement>('[aria-label="Ver historial de Sol"]')!.click())
  return { llamadas, ir, router, consola, cuantas: (que: string) => llamadas.filter((l) => l.que === que).length }
}

async function entrar() {
  document.querySelector<HTMLInputElement>('[name=correo]')!.value = 'inclusion@example.test'
  document.querySelector<HTMLInputElement>('[name=clave]')!.value = 'clave-ficticia-123'
  await pulsar('Entrar')
}
const boton = (texto: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.startsWith(texto))
async function pulsar(texto: string) {
  const b = boton(texto)
  assert.ok(b, 'Falta el botón ' + texto)
  await act(async () => b.click())
}
const texto = () => document.body.textContent!
const fechas = (zona: string) => Array.from(document.querySelectorAll(`${zona} time`), (e) => e.getAttribute('datetime'))
/** Lista de la pantalla, sin contar la del reporte. */
const LISTA = '[aria-labelledby=episodios-titulo]'

test('historial: se elige al estudiante y se ven solo sus episodios, en orden, con la respuesta observada', async t => {
  const desordenados = [episodio(1, { efectividad: 'PARCIAL', antecedente: 'ESPERA' }), episodio(0), episodio(2, { efectividad: null }), episodio(3, { efectividad: 'NO' })]
  const { llamadas } = await abrir(t, desordenados)
  assert.match(texto(), /Historial de Sol/)
  assert.match(texto(), /4 episodios\. Del más reciente al más antiguo\./)
  assert.deepEqual(fechas(LISTA), [0, 1, 2, 3].map((n) => episodio(n).momento))
  const respuestas = Array.from(document.querySelectorAll(`${LISTA} .episodio dl > div:last-child dd`), (d) => d.textContent)
  assert.deepEqual(respuestas, ['Sí ayudó', 'Ayudó en parte', 'Sin valoración', 'No ayudó'])
  assert.match(texto(), /¿Qué pasó antes\?Tuvo que esperar¿Qué hizo\?Lloró¿Qué pasó después\?Hicimos una pausa/)
  assert.ok(llamadas.every((l) => !l.url.includes('/ninos/') || l.url.startsWith(API)))
})

test('historial: la fecha y la hora son de Ecuador aunque el equipo esté en otra zona', async t => {
  await abrir(t, [episodio(0)])
  assert.equal(new Date().getTimezoneOffset(), -540) // el equipo está en Tokio
  assert.match(document.querySelector(`${LISTA} time`)!.textContent!, /18 de diciembre de 2026.*(23:30|11:30)/)
})

for (const cantidad of [100, 250]) {
  test(`historial: se leen todas las páginas con ${cantidad} episodios`, async t => {
    const { cuantas } = await abrir(t, varios(cantidad))
    assert.equal(document.querySelectorAll(`${LISTA} .episodio`).length, cantidad)
    assert.equal(cuantas(`GET ${API}historial`), cantidad === 100 ? 2 : 3)
  })
}

test('historial: un episodio nuevo durante la lectura no repite ninguno', async t => {
  const lista = varios(150)
  await abrir(t, [], {
    // Entre la primera y la segunda página llega un episodio, y todo se corre un lugar.
    [`GET ${API}historial`]: (n, url) => pagina(n === 1 ? lista : [episodio(-1), ...lista], url),
    // Sin contar el repetido, los 150 ya coinciden y no hace falta leer otra vez.
    [`GET ${API}reporte-basico`]: () => conteos(lista),
  })
  const vistas = fechas(LISTA)
  assert.equal(vistas.length, 150)
  assert.equal(new Set(vistas).size, 150)
})

test('historial: vacío, sin permiso y con error dicen cosas distintas', async t => {
  await t.test('vacío', async t => {
    await abrir(t)
    assert.match(texto(), /No hay registros de Sol\./)
  })
  await t.test('sin permiso no queda ningún dato', async t => {
    await abrir(t, [], { [`GET ${API}historial`]: fallo(403) })
    assert.match(texto(), /No tienes acceso a este historial\./)
    assert.doesNotMatch(texto(), /Sol|Inicial 2|No hay registros|detalle interno/)
    assert.equal(boton('Reintentar'), undefined)
  })
  await t.test('un estudiante ajeno o adolescente recibe el mismo texto y no se piden sus datos', async t => {
    const { ir, llamadas } = await abrir(t)
    for (const id of ['otro', 's3']) {
      await ir(id)
      assert.match(texto(), /No tienes acceso a este historial\./)
      assert.doesNotMatch(texto(), /Trueno|Octavo/)
      assert.ok(!llamadas.some((l) => l.url.includes(`/ninos/${id}/`)))
    }
  })
  for (const [nombre, respuesta, aviso] of [['500', fallo(500), /no pudo mostrar el historial/], ['sin conexión', sinRed, /No hay conexión con Ohana/]] as const) {
    await t.test(`${nombre}: no se dice que está vacío y se puede reintentar`, async t => {
      await abrir(t, [], { [`GET ${API}historial`]: (n, url) => n === 1 ? respuesta() : pagina([episodio(0)], url) })
      assert.match(texto(), aviso)
      assert.doesNotMatch(texto(), /No hay registros/)
      await pulsar('Reintentar')
      assert.equal(document.querySelectorAll(`${LISTA} .episodio`).length, 1)
    })
  }
})

test('historial: si falla la segunda página no se muestra una lista incompleta', async t => {
  await abrir(t, [], { [`GET ${API}historial`]: (n, url) => n === 1 ? pagina(varios(150), url) : fallo(500)() })
  assert.equal(document.querySelectorAll('.episodio').length, 0)
  assert.match(texto(), /no pudo mostrar el historial/)
})

test('historial: un episodio de otro estudiante no se muestra', async t => {
  await abrir(t, [], { [`GET ${API}historial`]: () => Response.json({ episodios: [episodio(0), episodio(1, {}, 's2')] }) })
  assert.equal(document.querySelectorAll('.episodio').length, 0)
})

test('historial: al cambiar de estudiante se borra lo anterior y se ignora la respuesta tardía', async t => {
  const tarde = Promise.withResolvers<Response>()
  const { ir, llamadas } = await abrir(t, [], { [`GET ${API}historial`]: () => tarde.promise })
  await ir('s2')
  assert.equal(llamadas.find((l) => l.que === `GET ${API}historial`)!.init.signal!.aborted, true)
  await act(async () => tarde.resolve(Response.json({ episodios: [episodio(0)] })))
  assert.match(texto(), /Historial de Mar/)
  assert.doesNotMatch(texto(), /Sol/)
  assert.equal(document.querySelectorAll('.episodio').length, 0)
})

test('historial: 401 y cerrar sesión retiran los datos; al volver a entrar se pueden elegir otra vez', async t => {
  await t.test('401', async t => {
    await abrir(t, [], { [`GET ${API}historial`]: fallo(401) })
    assert.match(texto(), /Inicia sesión/)
    assert.doesNotMatch(texto(), /Sol/)
  })
  await t.test('cerrar sesión con una respuesta pendiente', async t => {
    const tarde = Promise.withResolvers<Response>()
    await abrir(t, [], { [`GET ${API}historial`]: (n, url) => n === 1 ? tarde.promise : pagina([episodio(0)], url) })
    await pulsar('Cerrar sesión')
    await act(async () => tarde.resolve(Response.json({ episodios: [episodio(0)] })))
    assert.doesNotMatch(texto(), /Sol|Lloró/)
    await entrar()
    await act(async () => document.querySelector<HTMLElement>('[aria-label="Ver historial de Sol"]')!.click())
    assert.equal(document.querySelectorAll(`${LISTA} .episodio`).length, 1)
  })
})

test('historial: otra cuenta no abre la página ni pide datos', async t => {
  const { ir, llamadas } = await abrir(t, [], {}, 'REPRESENTANTE')
  await ir('s1')
  assert.match(texto(), /Espacio familiar/)
  assert.ok(!llamadas.some((l) => l.url.includes('/ninos/')))
})

test('nada del estudiante llega a la consola, al almacenamiento ni al título de la pestaña', async t => {
  const { consola } = await abrir(t, varios(3))
  assert.equal(document.title, 'Historial ABC · Ohana')
  assert.deepEqual(consola.map((m) => m.mock.callCount()), [0, 0, 0, 0, 0])
  assert.deepEqual(Object.keys(localStorage), ['ohana-ajustes-visuales'])
  assert.equal(sessionStorage.length, 0)
  assert.doesNotMatch(JSON.stringify(history.state ?? {}), /Sol/)
})

const reporte = () => document.querySelector('#reporte')

test('reporte: se previsualiza y se exporta con el período, los conteos y todos los episodios', async t => {
  const imprimir = t.mock.fn()
  window.print = imprimir
  await abrir(t, [episodio(0), episodio(1, { efectividad: 'PARCIAL' }), episodio(2, { efectividad: 'NO' }), episodio(3, { efectividad: null })])
  assert.ok(reporte()!.classList.contains('solo-impresion'))
  await pulsar('Ver vista previa')
  assert.equal(reporte()!.classList.contains('solo-impresion'), false)
  const contenido = reporte()!.textContent!
  assert.match(contenido, /EstudianteSolGradoInicial 2PeríodoDel 15 de diciembre de 2026 al 18 de diciembre de 2026Episodios4Sí ayudó1Ayudó en parte1No ayudó1Sin valoración1/)
  assert.match(contenido, /Del más reciente al más antiguo/)
  assert.deepEqual(fechas('#reporte'), fechas(LISTA))
  assert.equal(imprimir.mock.callCount(), 0)
  await pulsar('Exportar PDF')
  assert.equal(imprimir.mock.callCount(), 1)
})

test('reporte: con más de 100 episodios salen todos', async t => {
  await abrir(t, varios(250))
  assert.equal(reporte()!.querySelectorAll('.episodio').length, 250)
})

test('reporte: si los conteos no coinciden se lee otra vez, y si siguen sin coincidir no se exporta', async t => {
  await t.test('llegó un episodio entre las dos lecturas', async t => {
    const nueva = [episodio(-1), episodio(0)]
    await abrir(t, [], {
      [`GET ${API}historial`]: (n, url) => pagina(n === 1 ? [episodio(0)] : nueva, url),
      [`GET ${API}reporte-basico`]: () => conteos(nueva),
    })
    assert.equal(reporte()!.querySelectorAll('.episodio').length, 2)
    assert.equal(document.querySelectorAll(`${LISTA} .episodio`).length, 2)
  })
  await t.test('un episodio repetido entre páginas no altera la comparación', async t => {
    const nueva = [episodio(-1), ...varios(150)]
    await abrir(t, [], {
      [`GET ${API}historial`]: (n, url) => pagina(n === 1 ? varios(150) : nueva, url),
      [`GET ${API}reporte-basico`]: () => conteos(nueva),
    })
    assert.equal(reporte()!.querySelectorAll('.episodio').length, 151)
  })
  await t.test('falta un episodio', async t => {
    const { cuantas } = await abrir(t, varios(3), { [`GET ${API}reporte-basico`]: () => conteos(varios(3), 1) })
    assert.equal(cuantas(`GET ${API}historial`), 2)
    assert.equal(reporte(), null)
    assert.equal(boton('Ver vista previa'), undefined)
    assert.match(texto(), /no coincide con los conteos del servidor/)
    // Con Ctrl+P sale este aviso y no una lista incompleta.
    assert.match(document.querySelector('.solo-impresion')!.textContent!, /no está listo/)
  })
})

for (const [nombre, respuesta, aviso] of [['500', fallo(500), /No se pudo comprobar/], ['sin conexión', sinRed, /No hay conexión para comprobar/]] as const) {
  test(`reporte: si reporte-basico falla (${nombre}), el historial sigue y solo se bloquea el PDF`, async t => {
    await abrir(t, varios(2), { [`GET ${API}reporte-basico`]: (n) => n === 1 ? respuesta() : conteos(varios(2)) })
    assert.match(texto(), aviso)
    assert.equal(document.querySelectorAll(`${LISTA} .episodio`).length, 2)
    assert.equal(reporte(), null)
    await pulsar('Reintentar')
    assert.ok(reporte())
  })
}

test('reporte: vacío no se exporta, y un 403 retira todos los datos', async t => {
  await t.test('vacío', async t => {
    await abrir(t)
    assert.match(texto(), /No hay registros para exportar/)
    assert.equal(reporte(), null)
  })
  await t.test('403', async t => {
    await abrir(t, varios(2), { [`GET ${API}reporte-basico`]: fallo(403) })
    assert.match(texto(), /No tienes acceso a este historial/)
    assert.doesNotMatch(texto(), /Sol|Lloró/)
  })
})
