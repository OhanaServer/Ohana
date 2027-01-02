import type { Rol } from './api/sesion'

/** Datos que acompañan a la navegación. Nunca llevan la clave ni el token. */
export type Viaje = {
  /** Rol de la tarjeta o el acceso elegido. La cuenta decide el rol real. */
  elegido?: Rol
  /** Página que se abre después de iniciar sesión, si no es la del rol. */
  destino?: '/historial' | '/consentimiento'
  /** Se eligió en la portada: "Volver" regresa allí. */
  portada?: boolean
}
