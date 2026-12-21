CREATE TABLE usuarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  correo text NOT NULL UNIQUE,
  clave text NOT NULL,
  rol text NOT NULL CHECK (rol IN ('FAMILIA','DOCENTE','PSICOLOGO'))
);

CREATE TABLE sesiones (
  huella text PRIMARY KEY,
  usuario_id uuid NOT NULL REFERENCES usuarios(id),
  vence timestamptz NOT NULL
);
CREATE INDEX sesiones_vence_idx ON sesiones (vence);

CREATE TABLE perfiles_ninos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  familia_id uuid NOT NULL REFERENCES usuarios(id),
  alias varchar(40) NOT NULL,
  edad smallint NOT NULL CHECK (edad BETWEEN 3 AND 8)
);
CREATE INDEX perfiles_familia_idx ON perfiles_ninos (familia_id);

CREATE TABLE consentimientos_lopdp (
  secuencia bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  perfil_id uuid NOT NULL REFERENCES perfiles_ninos(id),
  autorizante_id uuid NOT NULL REFERENCES usuarios(id),
  destinatario_id uuid NOT NULL REFERENCES usuarios(id),
  finalidad text NOT NULL CHECK (finalidad IN ('REGISTRO_ABC','INTERVENCION','HISTORIAL')),
  version text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('ACEPTAR','RECHAZAR','RETIRAR')),
  momento timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX consentimiento_perfil_idx ON consentimientos_lopdp
  (perfil_id, destinatario_id, finalidad, secuencia DESC);

CREATE TABLE registros_crisis_abc (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  perfil_id uuid NOT NULL REFERENCES perfiles_ninos(id),
  autor_id uuid NOT NULL REFERENCES usuarios(id),
  clave_reenvio uuid,
  momento timestamptz NOT NULL DEFAULT clock_timestamp(),
  antecedente text NOT NULL,
  conducta text NOT NULL,
  consecuencia text NOT NULL,
  tecnica text NOT NULL,
  video_object_key text NOT NULL,
  efectividad text CHECK (efectividad IN ('SI','PARCIAL','NO')),
  valorada_en timestamptz,
  UNIQUE (perfil_id, autor_id, clave_reenvio)
);
CREATE INDEX historial_perfil_idx ON registros_crisis_abc (perfil_id, momento DESC, id DESC);
CREATE INDEX valoraciones_perfil_idx ON registros_crisis_abc (perfil_id, tecnica, efectividad)
  WHERE efectividad IS NOT NULL;
