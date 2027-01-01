import { nombreTecnica, TOQUES } from '../crisis/catalogo'
import { diaYHora, respuestaDe, SIN_VALORACION, VALORACIONES, type Episodio } from './textos'

/** Se usa igual en la pantalla y en el PDF. */
export function ListaEpisodios({ episodios }: { episodios: Episodio[] }) {
  return (
    <ul className="episodios">
      {episodios.map((e) => (
        <li key={e.id} className="episodio">
          <p className="episodio-fecha"><time dateTime={e.momento}>{diaYHora(e.momento)}</time></p>
          <dl>
            {TOQUES.map((t) => <div key={t.campo}><dt>{t.pregunta}</dt><dd>{respuestaDe(t.campo, e)}</dd></div>)}
            <div><dt>Apoyo sugerido</dt><dd>{nombreTecnica(e.tecnica)}</dd></div>
            <div>
              <dt>Respuesta observada</dt>
              <dd className={e.efectividad ? undefined : 'sin-valoracion'}>{e.efectividad ? VALORACIONES[e.efectividad] : SIN_VALORACION}</dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  )
}
