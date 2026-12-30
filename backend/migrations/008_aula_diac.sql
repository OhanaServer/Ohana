-- Se ejecuta con los permisos de quien consulta. RLS sobre students aplica
-- institución, pertenencia y, en docencia, asignación al curso actual.
CREATE OR REPLACE FUNCTION app_permiso_aula(estudiante uuid, requiere_analisis boolean)
RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
RETURN app_role() IN ('DOCENTE', 'DECE_INCLUSION') AND EXISTS (
  WITH ultimas AS (
    SELECT DISTINCT ON (c.finalidad) c.finalidad, c.decision, c.version, c.secuencia
    FROM students s JOIN consentimientos_lopdp c
      ON c.institution_id = s.institution_id AND c.perfil_id = s.id AND c.autorizante_id = s.familia_id
    WHERE s.institution_id = app_institution_id() AND s.id = estudiante
      AND ((c.finalidad = 'REGISTRO_ABC' AND c.destinatario_id = s.familia_id)
        OR (c.destinatario_id = app_user_id()
          AND c.finalidad IN ('INTERVENCION', 'HISTORIAL', 'ANALISIS_LOCAL', 'ANALISIS_EXTERNO_IA')))
    ORDER BY c.finalidad, c.secuencia DESC
  )
  SELECT 1 FROM ultimas base JOIN ultimas permiso ON permiso.secuencia > base.secuencia
  WHERE base.finalidad = 'REGISTRO_ABC' AND base.decision = 'ACEPTAR' AND base.version IN ('1.0.0', '1.1.0')
    AND permiso.finalidad = CASE app_role() WHEN 'DOCENTE' THEN 'INTERVENCION' ELSE 'HISTORIAL' END
    AND permiso.decision = 'ACEPTAR' AND permiso.version = '1.1.0'
    AND (NOT requiere_analisis OR EXISTS (
      SELECT 1 FROM ultimas analisis
      WHERE analisis.finalidad IN ('ANALISIS_LOCAL', 'ANALISIS_EXTERNO_IA')
        AND analisis.decision = 'ACEPTAR' AND analisis.version = '1.0.0'
        AND analisis.secuencia > permiso.secuencia
    ))
);
REVOKE ALL ON FUNCTION app_permiso_aula(uuid, boolean) FROM PUBLIC;

CREATE TABLE IF NOT EXISTS observaciones_aula (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL DEFAULT app_institution_id(),
  nino_id uuid NOT NULL,
  autor_id uuid NOT NULL DEFAULT app_user_id(),
  texto varchar(2000) NOT NULL CHECK (texto ~ '[^[:space:]]'),
  fecha timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (institution_id, nino_id) REFERENCES students(institution_id, id),
  FOREIGN KEY (institution_id, autor_id) REFERENCES users(institution_id, id)
);
CREATE INDEX IF NOT EXISTS observaciones_estudiante_idx
  ON observaciones_aula (institution_id, nino_id, fecha DESC, id DESC);

ALTER TABLE observaciones_aula ENABLE ROW LEVEL SECURITY;
ALTER TABLE observaciones_aula FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS observaciones_autorizadas ON observaciones_aula;
CREATE POLICY observaciones_autorizadas ON observaciones_aula
  USING (institution_id = app_institution_id() AND app_permiso_aula(nino_id, false))
  WITH CHECK (institution_id = app_institution_id() AND autor_id = app_user_id()
    AND app_permiso_aula(nino_id, false));

-- La relación compuesta impide validar para otro estudiante, incluso en la misma institución.
CREATE UNIQUE INDEX IF NOT EXISTS clinical_student_record_idx
  ON clinical_records (institution_id, student_id, id);
CREATE TABLE IF NOT EXISTS diac_validaciones (
  institution_id uuid NOT NULL DEFAULT app_institution_id(),
  nino_id uuid NOT NULL,
  expediente_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  estado text NOT NULL DEFAULT 'VALIDADO_DECE' CHECK (estado = 'VALIDADO_DECE'),
  validado_por uuid NOT NULL DEFAULT app_user_id(),
  validado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
  grado smallint NOT NULL CHECK (grado IN (1, 2, 3)),
  objetivo varchar(2000) NOT NULL CHECK (objetivo ~ '[^[:space:]]'),
  estrategia varchar(2000) NOT NULL CHECK (estrategia ~ '[^[:space:]]'),
  evaluacion varchar(2000) NOT NULL CHECK (evaluacion ~ '[^[:space:]]'),
  apoyo varchar(2000) NOT NULL CHECK (apoyo ~ '[^[:space:]]'),
  PRIMARY KEY (institution_id, nino_id, expediente_id, version),
  FOREIGN KEY (institution_id, nino_id, expediente_id) REFERENCES clinical_records(institution_id, student_id, id),
  FOREIGN KEY (institution_id, validado_por) REFERENCES users(institution_id, id)
);

ALTER TABLE diac_validaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE diac_validaciones FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS diac_dece ON diac_validaciones;
CREATE POLICY diac_dece ON diac_validaciones
  USING (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION'
    AND app_permiso_aula(nino_id, true))
  WITH CHECK (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION'
    AND validado_por = app_user_id() AND app_permiso_aula(nino_id, true));
