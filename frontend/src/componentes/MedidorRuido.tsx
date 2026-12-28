import { Estado, type TipoEstado } from './Estado'
import { REFERENCIA_DB, useMedidorRuido, type EstadoMedidor, type Nivel } from './useMedidorRuido'

const NIVELES: Record<Nivel, { estado: TipoEstado; texto: string }> = {
    tranquilo: { estado: 'estable', texto: 'Ruido tranquilo' },
    moderado: { estado: 'atencion', texto: 'Ruido moderado' },
    alto: { estado: 'alerta', texto: 'Ruido alto: considera una pausa de calma' },
}

const AVISOS: Partial<Record<EstadoMedidor, string>> = {
    pidiendo: 'Esperando el permiso del micrófono…',
    denegado: 'El medidor no está disponible porque no se dio permiso al micrófono. Puedes activarlo en los ajustes del navegador. El resto del aula funciona igual.',
    'no-disponible': 'Este dispositivo no tiene micrófono disponible. El resto del aula funciona igual.',
    error: 'El medidor se detuvo. Puedes volver a iniciarlo. El resto del aula funciona igual.',
}

/** Medidor de ruido del aula (OH-54). No graba ni envía audio. */
export function MedidorRuido() {
    const { estado, db, nivel, iniciar, detener } = useMedidorRuido()
    const midiendo = estado === 'midiendo'
    const info = nivel ? NIVELES[nivel] : null
    const relleno = db === null ? 0 : Math.min(100, Math.max(0, ((db - 30) / 60) * 100))

    return (
        <section className="medidor" aria-labelledby="medidor-titulo">
            <h2 id="medidor-titulo">Ruido del aula</h2>

            {midiendo && db !== null && info ? (
                <div className="medidor-lectura">
                    <p className="medidor-valor"><span aria-hidden="true">≈</span> {db} <abbr title="decibeles aproximados">dB</abbr></p>
                    {/* Solo se anuncia el cambio de nivel, no cada número. */}
                    <div role="status"><Estado tipo={info.estado} /> <span className="medidor-texto">{info.texto}</span></div>
                    <div className={`medidor-barra ${info.estado}`} aria-hidden="true"><span style={{ width: `${relleno}%` }} /></div>
                </div>
            ) : (
                <p className="medidor-texto" role="status">{AVISOS[estado] ?? 'Mide el ruido del aula con el micrófono de este dispositivo.'}</p>
            )}

            {midiendo ? (
                <button type="button" className="boton secundario" onClick={detener}>Detener medidor</button>
            ) : (
                <button type="button" className="boton" onClick={iniciar} aria-disabled={estado === 'pidiendo'}>
                    {estado === 'error' ? 'Volver a iniciar' : 'Iniciar medidor'}
                </button>
            )}

            <p className="medidor-nota">
                Valor aproximado: se toma la señal máxima del micrófono como {REFERENCIA_DB} dB y no está calibrado, así que cambia según el dispositivo.
                Solo se calcula el volumen en este dispositivo: <strong>no se graba ni se envía audio</strong>.
            </p>
        </section>
    )
}