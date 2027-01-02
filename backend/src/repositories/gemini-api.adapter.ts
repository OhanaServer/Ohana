import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Categoria } from '../entities/domain';
import { ErrorDominio } from '../entities/errores';
import type { MotorConfigurado } from '../ports/output';

export type ProveedorIA = 'local' | 'gemini';

export interface GeminiConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
}

const MODELO_DEFECTO = 'gemini-2.5-flash';
const BASE_URL_DEFECTO = 'https://generativelanguage.googleapis.com';
const TIMEOUT_MS_DEFECTO = 8000;

const categoriasValidas = new Set<Categoria>(['AMBIENTE', 'TRANSICIONES', 'TIEMPOS']);

const sobreGemini = z.object({
  candidates: z.array(z.object({
    content: z.object({
      parts: z.array(z.object({
        text: z.string().optional(),
        thought: z.boolean().optional(),
      })).min(1),
    }).optional(),
  })).min(1),
});

const instruccionSistema =
  'Eres un asistente de orientación pedagógica general para adultos (docentes y equipo DECE). ' +
  'No emitas diagnósticos, etiquetas clínicas, causas médicas ni prescripciones. ' +
  'Responde únicamente con JSON válido con una sola clave "ajuste" y exactamente uno de estos valores: ' +
  'ESPACIO_TRANQUILO (para AMBIENTE), SECUENCIA_VISUAL (para TRANSICIONES) o TURNO_VISIBLE (para TIEMPOS). ' +
  'Sin texto adicional ni otros campos.';

export function proveedorIA(env: NodeJS.ProcessEnv = process.env): ProveedorIA {
  const valor = (env.IA_PROVIDER ?? 'local').trim().toLowerCase();
  if (valor === '' || valor === 'local') return 'local';
  if (valor === 'gemini') return 'gemini';
  throw new Error('IA_PROVIDER inválido. Usa local o gemini.');
}

export function parsearTimeoutGemini(
  valor: string | undefined = process.env.GEMINI_TIMEOUT_MS,
  defecto = TIMEOUT_MS_DEFECTO,
): number {
  if (valor === undefined || valor.trim() === '') return defecto;
  const limpio = valor.trim();
  if (!/^[1-9]\d*$/.test(limpio)) return defecto;
  const ms = Number(limpio);
  return Number.isSafeInteger(ms) && ms > 0 ? ms : defecto;
}

export function configurarGemini(env: NodeJS.ProcessEnv = process.env): GeminiConfig {
  const apiKey = (env.GEMINI_API_KEY ?? '').trim();
  const model = (env.GEMINI_MODEL ?? '').trim() || MODELO_DEFECTO;
  const baseUrl = ((env.GEMINI_API_BASE_URL ?? '').trim() || BASE_URL_DEFECTO).replace(/\/+$/, '');
  const timeoutMs = parsearTimeoutGemini(env.GEMINI_TIMEOUT_MS, TIMEOUT_MS_DEFECTO);
  return { apiKey, model, baseUrl, timeoutMs };
}

function construirEndpoint(baseUrl: string, model: string): string {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new ErrorDominio('indisponible');
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new ErrorDominio('indisponible');
  }
  return `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
}

// Adaptador HTTP hacia Gemini usando fetch nativo. Solo envía la categoría anonimizada.
// Nunca incluye la clave en la URL ni registra cuerpos, claves o errores crudos.
@Injectable()
export class GeminiApiAdapter implements MotorConfigurado {
  readonly finalidad = 'ANALISIS_EXTERNO_IA';
  constructor(private readonly config: GeminiConfig = configurarGemini()) {}

  get timeoutMs(): number {
    return this.config.timeoutMs;
  }

  async analizar(categoria: Categoria, cancelacion: AbortSignal): Promise<unknown> {
    if (cancelacion.aborted) throw new ErrorDominio('indisponible');
    if (!categoriasValidas.has(categoria)) throw new ErrorDominio('riesgo');
    if (!this.config.apiKey || !this.config.model) throw new ErrorDominio('indisponible');

    const endpoint = construirEndpoint(this.config.baseUrl, this.config.model);
    const signal = AbortSignal.any([cancelacion, AbortSignal.timeout(this.config.timeoutMs)]);
    const cuerpo = JSON.stringify({
      systemInstruction: { parts: [{ text: instruccionSistema }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify({ categoria }) }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            ajuste: {
              type: 'STRING',
              enum: ['ESPACIO_TRANQUILO', 'SECUENCIA_VISUAL', 'TURNO_VISIBLE'],
            },
          },
          required: ['ajuste'],
        },
      },
    });

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.config.apiKey,
        },
        body: cuerpo,
        signal,
      });
    } catch {
      throw new ErrorDominio('indisponible');
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new ErrorDominio('indisponible');
    }

    let textoRespuesta: string;
    try {
      textoRespuesta = await res.text();
    } catch {
      throw new ErrorDominio('indisponible');
    }

    let sobre: unknown;
    try {
      sobre = JSON.parse(textoRespuesta) as unknown;
    } catch {
      return null;
    }

    const parsed = sobreGemini.safeParse(sobre);
    if (!parsed.success) return null;

    const [candidato] = parsed.data.candidates;
    const partes = candidato?.content?.parts;
    if (!partes) return null;

    const texto = partes
      .filter(p => !p.thought && typeof p.text === 'string')
      .map(p => p.text ?? '')
      .join('');
    if (texto.trim() === '') return null;

    try {
      return JSON.parse(texto) as unknown;
    } catch {
      return texto;
    }
  }
}
