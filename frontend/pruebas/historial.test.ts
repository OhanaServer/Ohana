// OH-19: historial ABC, reporte PDF y borrador DIAC. Se corren con: npm test
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createServer } from 'vite'
import { responderHistorial } from '../src/historial/prueba.ts'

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
const CAMPOS = { objetivo: 'Objetivo propuesto', estrategia: 'Estrategia propuesta', evaluacion: 'Evaluación propuesta', apoyo: 'Apoyo propuesto' }
const borrador = (pedido: { expedienteId: string; grado: number }) => ({
  estado: 'PENDIENTE_VALIDACION_HUMANA', requiereValidacionHumana: true, exportable: false, editable: true, aprobado: false, respaldoLocal: false,
  observaciones: ['Se señaló ruido.'], sugerencias: ['Apoyo propuesto'], limites: ['Requiere validación humana.'],
  referencias: [{ tema: 'LOEI', fuente: 'Ley', url: 'https://example.test/ley.pdf', revision: 'Comprobar.' }],
  ...pedido, campos: CAMPOS,
})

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
    if (que.endsWith('/expedientes')) return Response.json({ expedientes: [{ expedienteId: 'x1' }] })
    if (que === `POST ${API}diac`) return Response.json(borrador(JSON.parse(String(init.body))))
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
  assert.equal(reporte(), null)
  await pulsar('Ver vista previa')
  const contenido = reporte()!.textContent!
  assert.match(contenido, /EstudianteSolGradoInicial 2PeríodoDel 15 de diciembre de 2026 al 18 de diciembre de 2026Episodios4Sí ayudó1Ayudó en parte1No ayudó1Sin valoración1/)
  assert.match(contenido, /Del más reciente al más antiguo/)
  assert.deepEqual(fechas('#reporte'), fechas(LISTA))
  assert.equal(imprimir.mock.callCount(), 0)
  await pulsar('Exportar PDF')
  assert.equal(imprimir.mock.callCount(), 1)
})

test('reporte: el contenido solo está en la página con la vista previa abierta', async t => {
  const cerrada = () => {
    assert.ok(!reporte())
    assert.equal(document.querySelectorAll('.episodio').length, 3) // solo los de la lista de la pantalla
    assert.equal(boton('Exportar PDF'), undefined)
    // Lo único que sale con Ctrl+P.
    const avisos = Array.from(document.querySelectorAll('.solo-impresion'), (e) => e.textContent!)
    assert.equal(avisos.length, 1)
    assert.match(avisos[0], /Abre la vista previa/)
    assert.doesNotMatch(avisos[0], /Sol|Inicial/)
  }
  await abrir(t, varios(3))
  cerrada()
  await pulsar('Ver vista previa')
  assert.equal(reporte()!.querySelectorAll('.episodio').length, 3)
  assert.equal(document.querySelector('.solo-impresion'), null)
  await pulsar('Ocultar vista previa')
  cerrada()
})

test('reporte: con más de 100 episodios salen todos', async t => {
  await abrir(t, varios(250))
  await pulsar('Ver vista previa')
  assert.equal(reporte()!.querySelectorAll('.episodio').length, 250)
})

test('reporte: si los conteos no coinciden se lee otra vez, y si siguen sin coincidir no se exporta', async t => {
  await t.test('llegó un episodio entre las dos lecturas', async t => {
    const nueva = [episodio(-1), episodio(0)]
    await abrir(t, [], {
      [`GET ${API}historial`]: (n, url) => pagina(n === 1 ? [episodio(0)] : nueva, url),
      [`GET ${API}reporte-basico`]: () => conteos(nueva),
    })
    await pulsar('Ver vista previa')
    assert.equal(reporte()!.querySelectorAll('.episodio').length, 2)
    assert.equal(document.querySelectorAll(`${LISTA} .episodio`).length, 2)
  })
  await t.test('un episodio repetido entre páginas no altera la comparación', async t => {
    const nueva = [episodio(-1), ...varios(150)]
    await abrir(t, [], {
      [`GET ${API}historial`]: (n, url) => pagina(n === 1 ? varios(150) : nueva, url),
      [`GET ${API}reporte-basico`]: () => conteos(nueva),
    })
    await pulsar('Ver vista previa')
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
    assert.equal(boton('Ver vista previa'), undefined)
    await pulsar('Reintentar')
    await pulsar('Ver vista previa')
    assert.ok(reporte())
  })
}

test('reporte: vacío no se exporta, y un 403 retira todos los datos', async t => {
  await t.test('vacío', async t => {
    await abrir(t)
    assert.match(texto(), /No hay registros para exportar/)
    assert.equal(boton('Ver vista previa'), undefined)
    assert.equal(reporte(), null)
  })
  await t.test('403', async t => {
    await abrir(t, varios(2), { [`GET ${API}reporte-basico`]: fallo(403) })
    assert.match(texto(), /No tienes acceso a este historial/)
    assert.doesNotMatch(texto(), /Sol|Lloró/)
  })
})

const campo = (nombre: string) => document.querySelector<HTMLTextAreaElement>(`textarea[name=${nombre}]`)!
async function cambiar(control: HTMLElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value')!.set!.call(control, valor)
    control.dispatchEvent(new ventana.Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }) as never)
  })
}
const grado = () => document.querySelector<HTMLSelectElement>('#diac-grado')!
/** Elige el grado y pide el borrador. */
async function conBorrador(numero = '2') {
  await cambiar(grado(), numero)
  await pulsar('Preparar borrador')
}

test('DIAC: el borrador se puede corregir, dice que no está validado y no entra en el PDF', async t => {
  const { llamadas, cuantas } = await abrir(t, varios(3))
  assert.equal(cuantas(`POST ${API}diac`), 0) // solo a pedido
  await pulsar('Preparar borrador')
  assert.match(texto(), /Elige el grado de adaptación/)
  assert.equal(cuantas(`POST ${API}diac`), 0)
  await conBorrador()
  assert.equal(llamadas.find((l) => l.que === `POST ${API}diac`)!.init.body, JSON.stringify({ expedienteId: 'x1', grado: 2 }))
  assert.match(texto(), /Borrador sin validarBorrador DIAC de Sol, grado 2/)
  assert.doesNotMatch(texto(), /VALIDADO/)
  await cambiar(campo('objetivo'), 'Objetivo corregido')
  assert.equal(campo('objetivo').value, 'Objetivo corregido')
  await pulsar('Ver vista previa')
  assert.doesNotMatch(reporte()!.textContent!, /propuest|corregido/)
})

test('DIAC: antes de borrar las correcciones se avisa, al cambiar de grado o pedir otro borrador', async t => {
  const { cuantas } = await abrir(t, varios(3))
  await conBorrador()
  await cambiar(grado(), '1') // sin correcciones no hace falta preguntar
  assert.equal(campo('objetivo'), null)
  await pulsar('Preparar borrador')
  await cambiar(campo('objetivo'), 'Corregido')
  await cambiar(grado(), '3')
  assert.match(texto(), /¿Borrar tus correcciones\?/)
  assert.equal(grado().value, '1')
  await pulsar('Conservar')
  assert.equal(campo('objetivo').value, 'Corregido')
  assert.equal(grado().value, '1')
  await pulsar('Preparar otro borrador')
  assert.equal(cuantas(`POST ${API}diac`), 2)
  await pulsar('Borrar y continuar')
  assert.equal(cuantas(`POST ${API}diac`), 3)
  assert.equal(campo('objetivo').value, 'Objetivo propuesto')
  await cambiar(campo('objetivo'), 'Corregido')
  await cambiar(grado(), '3')
  await pulsar('Borrar y continuar')
  assert.equal(grado().value, '3')
  assert.equal(campo('objetivo'), null)
})

for (const [estado, aviso] of [[403, /No tienes permiso para usar el DIAC/], [404, /No encontramos ese expediente/], [422, /no hay registros suficientes/], [502, /no se puede usar/], [503, /La IA no está disponible/], [0, /No hay conexión para preparar/]] as const) {
  test(`DIAC: ${estado || 'sin conexión'} se explica, y el historial y el PDF siguen`, async t => {
    window.print = t.mock.fn()
    await abrir(t, varios(3), { [`POST ${API}diac`]: estado ? fallo(estado) : sinRed })
    await conBorrador()
    assert.match(texto(), aviso)
    assert.doesNotMatch(texto(), /detalle interno|Borrador sin validar/)
    assert.equal(document.querySelectorAll(`${LISTA} .episodio`).length, 3)
    await pulsar('Ver vista previa')
    await pulsar('Exportar PDF')
    assert.equal((window.print as unknown as ReturnType<typeof t.mock.fn>).mock.callCount(), 1)
  })
}

test('DIAC: si el 403 también alcanza al historial, se retira todo', async t => {
  await abrir(t, varios(3), {
    [`POST ${API}diac`]: fallo(403),
    [`GET ${API}reporte-basico`]: (n) => n === 1 ? conteos(varios(3)) : fallo(403)(),
  })
  await conBorrador()
  assert.match(texto(), /No tienes acceso a este historial/)
  assert.doesNotMatch(texto(), /Sol|Lloró/)
})

test('DIAC: si falla otro borrador, el anterior sigue', async t => {
  await abrir(t, varios(3), { [`POST ${API}diac`]: (n, _, init) => n === 1 ? Response.json(borrador(JSON.parse(String(init.body)))) : fallo(503)() })
  await conBorrador()
  await pulsar('Preparar otro borrador')
  assert.match(texto(), /La IA no está disponible ahora\. El borrador anterior sigue aquí/)
  assert.equal(campo('objetivo').value, 'Objetivo propuesto')
})

test('DIAC: sin expediente, con varios y con error al buscarlo', async t => {
  await t.test('ninguno', async t => {
    await abrir(t, varios(3), { [`GET ${API}expedientes`]: () => Response.json({ expedientes: [] }) })
    assert.match(texto(), /Sol todavía no tiene un expediente/)
    assert.equal(boton('Preparar borrador'), undefined)
    await pulsar('Ver vista previa')
    assert.ok(reporte())
  })
  await t.test('varios: hay que elegir', async t => {
    const { llamadas } = await abrir(t, varios(3), { [`GET ${API}expedientes`]: () => Response.json({ expedientes: [{ expedienteId: 'x1' }, { expedienteId: 'x2' }] }) })
    await conBorrador()
    assert.match(texto(), /Elige un expediente\./)
    await cambiar(document.querySelector<HTMLElement>('#diac-expediente')!, 'x2')
    await pulsar('Preparar borrador')
    assert.match(String(llamadas.find((l) => l.que === `POST ${API}diac`)!.init.body), /"x2"/)
  })
  await t.test('error', async t => {
    await abrir(t, varios(3), { [`GET ${API}expedientes`]: (n) => n === 1 ? fallo(500)() : Response.json({ expedientes: [{ expedienteId: 'x1' }] }) })
    assert.match(texto(), /No se pudo buscar el expediente/)
    await pulsar('Ver vista previa')
    assert.ok(reporte())
    await pulsar('Reintentar')
    assert.ok(boton('Preparar borrador'))
  })
})

test('DIAC: un borrador de otro expediente o de otro grado se descarta', async t => {
  await abrir(t, varios(3), { [`POST ${API}diac`]: () => Response.json(borrador({ expedienteId: 'ajeno', grado: 2 })) })
  await conBorrador()
  assert.equal(campo('objetivo'), null)
})

test('DIAC: al cambiar de estudiante se borra el borrador y se ignora la respuesta tardía', async t => {
  const tarde = Promise.withResolvers<Response>()
  const { ir } = await abrir(t, varios(3), { [`POST ${API}diac`]: (n, _, init) => n === 1 ? Response.json(borrador(JSON.parse(String(init.body)))) : tarde.promise })
  await conBorrador()
  await pulsar('Preparar otro borrador')
  await ir('s2')
  await act(async () => tarde.resolve(Response.json(borrador({ expedienteId: 'x1', grado: 2 }))))
  assert.match(texto(), /Historial de Mar/)
  assert.doesNotMatch(texto(), /Sol|propuest/)
  assert.equal(grado().value, '')
})

const VALIDAR = `POST ${API}diac/validar`
/** Respuesta del servidor. Por defecto devuelve los campos con una marca, para saber de dónde sale lo que se muestra. */
const validada = (init: RequestInit, datos: object = {}) => {
  const { expedienteId, grado, campos } = JSON.parse(String(init.body))
  return Response.json({ expedienteId, grado, campos: { ...campos, apoyo: 'Apoyo según el servidor' }, estado: 'VALIDADO_DECE', version: 4, validadoEn: '2026-12-31T04:30:00.000Z', ...datos }, { status: 201 })
}
async function aprobar(inicio = 'Aprobar') {
  await pulsar(inicio)
  await pulsar('Sí, aprobar')
}

test('aprobar: pide confirmar con el estudiante y el grado, envía lo corregido y muestra lo que devolvió el servidor', async t => {
  const { llamadas, cuantas } = await abrir(t, varios(3), { [VALIDAR]: (_, __, init) => validada(init) })
  await conBorrador()
  await cambiar(campo('objetivo'), '  Objetivo corregido ')
  await pulsar('Aprobar DIAC')
  assert.match(texto(), /¿Aprobar el DIAC de Sol, grado 2\?/)
  assert.equal(cuantas(VALIDAR), 0)
  await pulsar('Seguir revisando')
  assert.equal(cuantas(VALIDAR), 0)
  await aprobar()
  assert.deepEqual(JSON.parse(String(llamadas.find((l) => l.que === VALIDAR)!.init.body)),
    { expedienteId: 'x1', grado: 2, campos: { ...CAMPOS, objetivo: 'Objetivo corregido' }, aprobado: true })
  // La fecha es de Ecuador: en UTC ya es 31 de diciembre.
  assert.match(texto(), /VALIDADO_DECEDIAC de Sol, grado 2Versión 4\. Aprobado el 30 de diciembre de 2026/)
  assert.match(texto(), /Objetivo corregido.*Apoyo según el servidor/)
  assert.doesNotMatch(texto(), /Borrador sin validar/)
  await pulsar('Ver vista previa')
  assert.doesNotMatch(reporte()!.textContent!, /corregido|VALIDADO/)
  await pulsar('Preparar otro borrador')
  assert.match(texto(), /¿Dejar de ver el DIAC validado\?/)
  await pulsar('Continuar')
  assert.match(texto(), /Borrador sin validar/)
  assert.doesNotMatch(texto(), /VALIDADO_DECE/)
})

test('aprobar: corregir mientras se envía no cambia lo enviado ni lo validado, y dos toques envían una vez', async t => {
  const pendiente = Promise.withResolvers<Response>()
  const { llamadas, cuantas } = await abrir(t, varios(3), { [VALIDAR]: () => pendiente.promise })
  await conBorrador()
  await pulsar('Aprobar DIAC')
  const si = boton('Sí, aprobar')!
  await act(async () => { si.click(); si.click() })
  assert.match(texto(), /Enviando la aprobación/)
  assert.doesNotMatch(texto(), /VALIDADO_DECE/)
  await cambiar(campo('objetivo'), 'Tarde')
  await cambiar(grado(), '3')
  await pulsar('Aprobar DIAC')
  assert.equal(cuantas(VALIDAR), 1)
  const { init } = llamadas.find((l) => l.que === VALIDAR)!
  assert.match(String(init.body), /"grado":2.*"Objetivo propuesto"/)
  await act(async () => pendiente.resolve(validada(init)))
  assert.match(texto(), /VALIDADO_DECE.*Objetivo propuesto/)
  assert.doesNotMatch(texto(), /Tarde/)
})

for (const [nombre, respuesta] of [['red', sinRed], ['500', fallo(500)], ['503', fallo(503)], ['respuesta sin validar', () => Response.json({ estado: 'PENDIENTE_VALIDACION_HUMANA' }, { status: 201 })]] as const) {
  test(`aprobar: si se pierde la confirmación (${nombre}) no se reenvía sola ni parece validado`, async t => {
    const { cuantas } = await abrir(t, varios(3), { [VALIDAR]: (n, _, init) => n === 1 ? respuesta() : validada(init, { version: 2 }) })
    await conBorrador()
    await cambiar(campo('objetivo'), 'Corregido')
    await aprobar()
    // Más que las esperas de los reintentos que el cliente sí hace al registrar una crisis (0,4 y 0,8 s).
    await act(async () => { await new Promise((listo) => setTimeout(listo, 1500)) })
    assert.equal(cuantas(VALIDAR), 1)
    assert.match(texto(), /No se pudo confirmar si el DIAC se aprobó/)
    assert.doesNotMatch(texto(), /VALIDADO_DECE/)
    assert.equal(campo('objetivo').value, 'Corregido')
    await pulsar('Aprobar otra vez')
    assert.match(texto(), /Si se guardó, esta será otra versión/)
    assert.equal(cuantas(VALIDAR), 1)
    await pulsar('Sí, aprobar')
    assert.equal(cuantas(VALIDAR), 2)
    assert.match(texto(), /Versión 2\..*puede existir otra versión/)
  })
}

test('aprobar: el aviso de un envío sin confirmar pertenece a su expediente', async t => {
  await abrir(t, varios(3), {
    [`GET ${API}expedientes`]: () => Response.json({ expedientes: [{ expedienteId: 'x1' }, { expedienteId: 'x2' }] }),
    [VALIDAR]: sinRed,
  })
  const elegir = (id: string) => cambiar(document.querySelector<HTMLElement>('#diac-expediente')!, id)
  await elegir('x1')
  await conBorrador()
  await aprobar()
  assert.match(texto(), /No se pudo confirmar si el DIAC se aprobó/)
  await elegir('x2')
  await pulsar('Borrar y continuar')
  assert.doesNotMatch(texto(), /No se pudo confirmar/)
  await pulsar('Preparar borrador')
  assert.ok(boton('Aprobar DIAC'))
  assert.equal(boton('Aprobar otra vez'), undefined)
  await elegir('x1')
  assert.match(texto(), /No se pudo confirmar si el DIAC se aprobó/)
  await pulsar('Preparar borrador')
  assert.ok(boton('Aprobar otra vez'))
})

test('aprobar: los rechazos dicen que no se aprobó y conservan las correcciones', async t => {
  for (const [estado, aviso] of [[400, /no aceptó los campos y este envío no se aprobó/], [404, /No encontramos ese expediente.*no se aprobó/]] as const) {
    await t.test(String(estado), async t => {
      await abrir(t, varios(3), { [VALIDAR]: fallo(estado) })
      await conBorrador()
      await cambiar(campo('objetivo'), 'Corregido')
      await aprobar()
      assert.match(texto(), aviso)
      assert.doesNotMatch(texto(), /VALIDADO_DECE|No se pudo confirmar/)
      assert.equal(campo('objetivo').value, 'Corregido')
    })
  }
  await t.test('403 borra el borrador y el historial sigue', async t => {
    await abrir(t, varios(3), { [VALIDAR]: fallo(403) })
    await conBorrador()
    await aprobar()
    assert.match(texto(), /No tienes permiso para usar el DIAC/)
    assert.equal(campo('objetivo'), null)
    assert.equal(document.querySelectorAll(`${LISTA} .episodio`).length, 3)
    await cambiar(grado(), '1') // los controles no quedan bloqueados
    assert.equal(grado().value, '1')
  })
  await t.test('401 cierra la sesión y no queda nada', async t => {
    await abrir(t, varios(3), { [VALIDAR]: fallo(401) })
    await conBorrador()
    await aprobar()
    assert.match(texto(), /Inicia sesión/)
    assert.doesNotMatch(texto(), /Sol|propuest/)
  })
})

/** Ni el historial ni el reporte están en la página, y no hay forma de exportarlos. */
function sinHistorial() {
  assert.equal(document.querySelectorAll('.episodio').length, 0)
  assert.ok(!reporte())
  for (const nombre of ['Ver vista previa', 'Ocultar vista previa', 'Exportar PDF']) assert.ok(!boton(nombre), nombre)
  assert.doesNotMatch(texto(), /Lloró|no cambian/)
}
const conHistorial = () => {
  assert.equal(document.querySelectorAll(`${LISTA} .episodio`).length, 3)
  assert.ok(!reporte()) // la vista previa vuelve cerrada
  assert.ok(boton('Ver vista previa'))
  assert.match(texto(), /No tienes permiso para usar el DIAC.*La familia debe autorizar el análisis/)
}
const REPORTE = `GET ${API}reporte-basico`

test('permiso: con un DIAC aprobado, un 403 al pedir otro borrador borra los cuatro campos', async t => {
  await abrir(t, varios(3), {
    [`POST ${API}diac`]: (n, _, init) => n === 1 ? Response.json(borrador(JSON.parse(String(init.body)))) : fallo(403)(),
    [VALIDAR]: (_, __, init) => validada(init),
  })
  await conBorrador()
  await aprobar()
  assert.match(texto(), /VALIDADO_DECE/)
  await pulsar('Preparar otro borrador')
  await pulsar('Continuar')
  assert.doesNotMatch(texto(), /VALIDADO_DECE|Borrador sin validar|Objetivo propuesto|Estrategia propuesta|Evaluación propuesta|Apoyo según el servidor/)
  conHistorial()
})

for (const [accion, ruta] of [['preparar', `POST ${API}diac`], ['aprobar', VALIDAR]] as const) {
  test(`permiso: tras un 403 al ${accion}, el historial y el reporte no están en la página mientras se comprueba`, async t => {
    const pendiente = Promise.withResolvers<Response>()
    const { cuantas } = await abrir(t, varios(3), { [ruta]: fallo(403), [REPORTE]: (n) => n === 2 ? pendiente.promise : conteos(varios(3)) })
    await pulsar('Ver vista previa')
    await conBorrador()
    if (accion === 'aprobar') await aprobar()
    sinHistorial()
    assert.ok(!campo('objetivo'))
    assert.match(texto(), /Comprobando si todavía tienes permiso/)
    assert.match(document.querySelector('.solo-impresion')!.textContent!, /No se puede imprimir/)
    await pulsar('Preparar borrador') // bloqueado hasta confirmar el permiso
    assert.equal(cuantas(`POST ${API}diac`), 1)
    await act(async () => pendiente.resolve(conteos(varios(3))))
    conHistorial()
    await pulsar('Preparar borrador')
    assert.equal(cuantas(`POST ${API}diac`), 2)
  })
}

for (const [nombre, respuesta, aviso] of [['sin conexión', sinRed, /No hay conexión para comprobar/], ['500', fallo(500), /Ohana no pudo comprobar/]] as const) {
  test(`permiso: si la comprobación falla (${nombre}), siguen retirados hasta que Reintentar confirme`, async t => {
    for (const final of ['correcta', '403'] as const) {
      await t.test(`respuesta ${final}`, async t => {
        const { cuantas } = await abrir(t, varios(3), {
          [`POST ${API}diac`]: fallo(403),
          [REPORTE]: (n) => n === 2 || n === 3 ? respuesta() : n > 3 && final === '403' ? fallo(403)() : conteos(varios(3)),
        })
        await conBorrador()
        for (const veces of [2, 3]) {
          assert.equal(cuantas(REPORTE), veces)
          sinHistorial()
          assert.match(texto(), aviso)
          await pulsar('Preparar borrador')
          assert.equal(cuantas(`POST ${API}diac`), 1)
          await pulsar('Reintentar')
        }
        if (final === 'correcta') return conHistorial()
        assert.match(texto(), /No tienes acceso a este historial/)
        assert.doesNotMatch(texto(), /Sol|Lloró|DIAC/)
        assert.ok(!boton('Reintentar'))
      })
    }
  })
}

test('permiso: el aviso de aprobación incierta se conserva', async t => {
  let retirado = false
  await abrir(t, varios(3), {
    [VALIDAR]: (n) => n === 1 ? sinRed() : fallo(403)(),
    [REPORTE]: (n) => n === 1 ? conteos(varios(3)) : retirado ? fallo(403)() : sinRed(),
  })
  await conBorrador()
  await aprobar()
  await aprobar()
  sinHistorial()
  assert.match(texto(), /No se pudo confirmar si el DIAC se aprobó/)
  retirado = true
  await pulsar('Reintentar')
  assert.match(texto(), /No tienes acceso a este historial\. No se pudo confirmar si el DIAC se aprobó/)
  assert.doesNotMatch(texto(), /Sol|Lloró/)
})

test('permiso: al cambiar de estudiante se ignora la comprobación tardía', async t => {
  const tarde = Promise.withResolvers<Response>()
  const { ir, llamadas } = await abrir(t, varios(3), { [`POST ${API}diac`]: fallo(403), [REPORTE]: (n) => n === 1 ? conteos(varios(3)) : tarde.promise })
  await conBorrador()
  await ir('s2')
  assert.equal(llamadas.filter((l) => l.que === REPORTE)[1].init.signal!.aborted, true)
  await act(async () => tarde.resolve(fallo(403)()))
  assert.match(texto(), /Historial de Mar/)
  assert.doesNotMatch(texto(), /No tienes|Sol|Comprobando si/)
})

test('aprobar: sin conexión no se envía', async t => {
  const { cuantas } = await abrir(t, varios(3))
  await conBorrador()
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  t.after(() => { delete (navigator as { onLine?: boolean }).onLine })
  await aprobar()
  assert.equal(cuantas(VALIDAR), 0)
  assert.match(texto(), /Este envío no salió/)
})

test('aprobar: con un campo vacío o demasiado largo no se puede', async t => {
  await abrir(t, varios(3))
  await conBorrador()
  for (const malo of ['   ', 'a'.repeat(2001)]) {
    await cambiar(campo('apoyo'), malo)
    await pulsar('Aprobar DIAC')
    assert.match(texto(), /Revisa los campos marcados/)
    assert.equal(boton('Sí, aprobar'), undefined)
  }
})

test('aprobar: si se cambia de estudiante, la confirmación tardía no se muestra; el DIAC no queda en el navegador', async t => {
  const pendiente = Promise.withResolvers<Response>()
  const { ir, llamadas, consola } = await abrir(t, varios(3), { [VALIDAR]: () => pendiente.promise })
  await conBorrador()
  await aprobar()
  await ir('s2')
  const { init } = llamadas.find((l) => l.que === VALIDAR)!
  assert.equal(init.signal!.aborted, false) // salir no anula lo que ya se envió
  await act(async () => pendiente.resolve(validada(init)))
  assert.match(texto(), /Historial de Mar/)
  assert.doesNotMatch(texto(), /VALIDADO_DECE|Sol|propuest/)
  assert.deepEqual(Object.keys(localStorage), ['ohana-ajustes-visuales'])
  assert.equal(sessionStorage.length, 0)
  assert.deepEqual(consola.map((m) => m.mock.callCount()), [0, 0, 0, 0, 0])
})

test('modo de prueba: los expedientes y los episodios no se repiten entre estudiantes', async () => {
  const ids: string[] = []
  for (const [final, alias] of [['0111', 'Sol'], ['0112', 'Mar'], ['0113', 'Luna'], ['0121', 'Río'], ['0122', 'Arena']]) {
    const leer = async (recurso: string) => (await responderHistorial({ id: `00000000-0000-4000-8000-00000000${final}`, alias }, recurso, new URLSearchParams('limite=250'), {}, null)).json()
    if (alias !== 'Río') ids.push(...(await leer('historial')).episodios.map((e: Episodio) => e.id))
    ids.push(...(await leer('expedientes')).expedientes.map((e: { expedienteId: string }) => e.expedienteId))
  }
  assert.equal(ids.length, 5 + 0 + 250 + 5 + 6)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
})
