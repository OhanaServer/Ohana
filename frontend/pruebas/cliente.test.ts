// Pruebas de regresión del cliente REST (OH-25). Se corren con: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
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
