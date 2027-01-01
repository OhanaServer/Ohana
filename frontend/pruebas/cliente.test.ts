// Pruebas de regresión del cliente REST (OH-25). Se corren con: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { crearCliente, ErrorApi, nuevaClave } from '../src/api/cliente.ts'

const CRISIS = { perfilId: '00000000-0000-4000-8000-000000000001', antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' } as const
const REGISTRADA = { tecnica: 'CIRCULO', video: '/api/v1/videos/circulo.mp4', guia: 'Guía', episodioId: '00000000-0000-4000-8000-000000000002' }

type Llamada = { token: string | null; clave: string | null }

/** fetch simulado: falla la red las primeras `fallas` veces y anota token y clave de cada intento. */
function fetchSimulado(fallas: number, llamadas: Llamada[], alFallar?: () => void): typeof fetch {
  return async (_url, init) => {
    const h = new Headers(init?.headers)
    llamadas.push({ token: h.get('Authorization'), clave: h.get('Idempotency-Key') })
    if (llamadas.length <= fallas) {
      alFallar?.()
      throw new TypeError('red caída')
    }
    return Response.json(REGISTRADA, { status: 201 })
  }
}

test('los reintentos conservan la clave y la identidad del primer intento', async () => {
  const llamadas: Llamada[] = []
  const cliente = crearCliente({ obtenerToken: () => 'token-a', fetch: fetchSimulado(1, llamadas) })
  const clave = nuevaClave()
  const r = await cliente.registrarCrisis(CRISIS, clave)
  assert.equal(r.episodioId, REGISTRADA.episodioId)
  assert.equal(llamadas.length, 2)
  assert.ok(llamadas.every((l) => l.clave === clave && l.token === 'Bearer token-a'))
})

test('si la sesión cambia durante el reintento, no se envía con la identidad del siguiente adulto', async () => {
  const llamadas: Llamada[] = []
  let token = 'token-a'
  // Se pierde la respuesta y, mientras se espera para reintentar, entra otro adulto.
  const cliente = crearCliente({ obtenerToken: () => token, fetch: fetchSimulado(1, llamadas, () => { token = 'token-b' }) })
  await assert.rejects(cliente.registrarCrisis(CRISIS, nuevaClave()), (e) => e instanceof ErrorApi && e.tipo === 'sin-sesion')
  assert.equal(llamadas.length, 1)
  assert.ok(llamadas.every((l) => l.token === 'Bearer token-a'))
})

test('el historial envía la paginación del contrato', async () => {
  let url = ''
  const cliente = crearCliente({
    obtenerToken: () => 't',
    fetch: async (u) => { url = String(u); return Response.json({ episodios: [], limite: 10, desde: 20, aviso: '' }) },
  })
  await cliente.historial('abc', undefined, { limite: 10, desde: 20 })
  assert.equal(url, '/api/v1/ninos/abc/historial?limite=10&desde=20')
  await cliente.historial('abc')
  assert.equal(url, '/api/v1/ninos/abc/historial')
})

test('cada consulta usa la sesión vigente y un 401 anterior no cierra la sesión nueva', async () => {
  let token = 'token-a'
  let cierres = 0
  const cabeceras: (string | null)[] = []
  const primera = Promise.withResolvers<Response>()
  const cliente = crearCliente({
    obtenerToken: () => token,
    onSesionTerminada: () => { cierres++ },
    fetch: async (_, init) => {
      cabeceras.push(new Headers(init?.headers).get('Authorization'))
      return cabeceras.length === 1 ? primera.promise : Response.json({ estudiantes: [] })
    },
  })
  const anterior = cliente.misEstudiantes()
  token = 'token-b'
  await cliente.misEstudiantes()
  primera.resolve(new Response(null, { status: 401 }))
  await assert.rejects(anterior, (e) => e instanceof ErrorApi && e.tipo === 'sin-sesion')
  assert.deepEqual(cabeceras, ['Bearer token-a', 'Bearer token-b'])
  assert.equal(cierres, 0)
})

for (const enCurso of [false, true]) {
  test('el fin de sesión cancela el reintento ' + (enCurso ? 'en curso' : 'pendiente'), async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const fin = new AbortController()
    let intentos = 0
    const cliente = crearCliente({
      obtenerToken: () => 'token-a',
      finSesion: fin.signal,
      fetch: async (_, init) => {
        intentos++
        if (intentos === 1) throw new TypeError('Respuesta perdida')
        return new Promise<Response>((_, rechazar) => {
          init?.signal?.addEventListener('abort', () => rechazar(init.signal?.reason), { once: true })
        })
      },
    })
    const registro = cliente.registrarCrisis(CRISIS, nuevaClave())
    await setImmediate() // El primer intento ya falló y el temporizador está pendiente.
    if (enCurso) t.mock.timers.tick(400)
    await setImmediate()
    assert.equal(intentos, enCurso ? 2 : 1)
    fin.abort()
    // Debe terminar sin avanzar el reloj hasta el siguiente reintento.
    await assert.rejects(registro, (e) => e instanceof ErrorApi && e.tipo === 'sin-sesion')
    t.mock.timers.tick(5000)
    assert.equal(intentos, enCurso ? 2 : 1)
  })
}

const ID = CRISIS.perfilId
const documento = { id: 'd1', studentId: ID, contentType: 'application/pdf', sizeBytes: 3, sha256: 'abc', createdAt: '2026-12-31T00:00:00.000Z' }

test('subir un documento envía lo que pide el contrato, una sola vez y con 120 segundos', async (t) => {
  const limites = t.mock.method(AbortSignal, 'timeout')
  const enviados: { url: string; cuerpo: unknown }[] = []
  let status = 201
  const cliente = crearCliente({ obtenerToken: () => 't', fetch: async (url, init) => {
    enviados.push({ url: String(url), cuerpo: init?.body && JSON.parse(String(init.body)) })
    return Response.json(init?.method === 'POST' ? { documento } : { documentos: [documento] }, { status })
  } })
  assert.equal((await cliente.subirDocumento(ID, 'AAAA')).sha256, 'abc')
  assert.deepEqual(enviados, [{ url: '/api/v1/documentos', cuerpo: { studentId: ID, contentType: 'application/pdf', contenidoBase64: 'AAAA' } }])
  status = 200
  assert.equal((await cliente.documentos(ID)).length, 1)
  assert.equal(enviados[1].url, `/api/v1/documentos?studentId=${ID}`)
  assert.deepEqual(limites.mock.calls.map((c) => c.arguments[0]), [120_000, 15_000])
  for (status of [413, 503]) {
    await assert.rejects(cliente.subirDocumento(ID, 'AAAA'), (e) => e instanceof ErrorApi && e.estado === status)
  }
  assert.equal(enviados.length, 4)
})

test('un documento de otro estudiante no llega a la vista', async () => {
  const ajeno = { ...documento, studentId: 'otro' }
  const cliente = crearCliente({ obtenerToken: () => 't', fetch: async (_u, init) => Response.json(init?.method === 'POST' ? { documento: ajeno } : { documentos: [ajeno] }) })
  await assert.rejects(cliente.documentos(ID), ErrorApi)
  await assert.rejects(cliente.subirDocumento(ID, 'AAAA'), ErrorApi)
})
