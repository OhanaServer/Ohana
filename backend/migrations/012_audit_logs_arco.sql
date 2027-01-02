-- OH-45: auditoría sin contenido sensible (audit_logs) y políticas RLS acotadas para supresión ARCO.
-- Solo DDL, índices, FORCE RLS y helpers LANGUAGE sql STABLE (sin triggers ni procedimientos de negocio).

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL DEFAULT app_institution_id() REFERENCES institutions(id),
  fecha timestamptz NOT NULL DEFAULT clock_timestamp(),
  accion text NOT NULL CHECK (accion IN (
    'ACCESO_HISTORIAL', 'ACCESO_PERFIL', 'ACCESO_DOCUMENTOS', 'ACCESO_ANALISIS',
    'ACCESO_DIAC', 'DECISION_CONSENTIMIENTO', 'DECISION_ANALISIS', 'SUPRESION_ARCO', 'ACCESO_HTTP'
  )),
  resultado text NOT NULL CHECK (resultado IN (
    'PERMITIDO', 'RECHAZADO_401', 'RECHAZADO_403', 'COMPLETADO', 'PARCIAL', 'ERROR'
  )),
  referencia_auditoria uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id uuid,
  rol text CHECK (rol IS NULL OR rol IN ('FAMILIA','PSICOLOGO','DOCENTE','REPRESENTANTE','DECE_INCLUSION'))
);
CREATE INDEX IF NOT EXISTS audit_logs_inst_fecha_idx ON audit_logs (institution_id, fecha DESC, id DESC);
CREATE INDEX IF NOT EXISTS audit_logs_ref_idx ON audit_logs (institution_id, referencia_auditoria);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_logs_insert ON audit_logs;
DROP POLICY IF EXISTS audit_logs_read_dece ON audit_logs;
-- Append-only para el rol de la API: solo INSERT y SELECT acotado a DECE_INCLUSION de la institución.
CREATE POLICY audit_logs_insert ON audit_logs FOR INSERT
  WITH CHECK (
    institution_id = app_institution_id()
    AND (actor_id IS NULL OR actor_id = app_user_id())
    AND (rol IS NULL OR rol = app_role())
  );
CREATE POLICY audit_logs_read_dece ON audit_logs FOR SELECT
  USING (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member());

-- Contexto transaccional exclusivo para supresión ARCO. Vale NULL/vacío fuera del borrado autorizado.
CREATE OR REPLACE FUNCTION app_arco_student_id() RETURNS uuid LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.arco_student_id', true), '')::uuid;

CREATE OR REPLACE FUNCTION app_titular_arco(estudiante uuid) RETURNS boolean LANGUAGE sql STABLE
  RETURN app_role() IN ('FAMILIA', 'REPRESENTANTE')
    AND app_is_member()
    AND estudiante = app_arco_student_id()
    AND EXISTS (
      SELECT 1 FROM students s
      WHERE s.institution_id = app_institution_id()
        AND s.id = estudiante
        AND s.familia_id = app_user_id()
    );
REVOKE ALL ON FUNCTION app_titular_arco(uuid) FROM PUBLIC;

-- students: sin subconsulta recursiva. Solo permite DELETE del estudiante fijado en app.arco_student_id por su titular.
DROP POLICY IF EXISTS student_arco_delete ON students;
CREATE POLICY student_arco_delete ON students AS RESTRICTIVE FOR DELETE
  USING (
    institution_id = app_institution_id()
    AND app_role() IN ('FAMILIA', 'REPRESENTANTE')
    AND app_is_member()
    AND familia_id = app_user_id()
    AND id = app_arco_student_id()
  );

-- Consentimientos y episodios: permitir borrado ARCO del titular sin abrir DELETE fuera de ese flujo.
DROP POLICY IF EXISTS consent_arco_delete ON consentimientos_lopdp;
CREATE POLICY consent_arco_delete ON consentimientos_lopdp AS RESTRICTIVE FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(perfil_id));

DROP POLICY IF EXISTS episode_arco_delete ON registros_crisis_abc;
CREATE POLICY episode_arco_delete ON registros_crisis_abc AS RESTRICTIVE FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(perfil_id));

-- Permitir supresión ARCO de episodios incluso después de un retiro previo de REGISTRO_ABC.
DROP POLICY IF EXISTS episode_consent ON registros_crisis_abc;
CREATE POLICY episode_consent ON registros_crisis_abc AS RESTRICTIVE
  USING (app_role() = 'PSICOLOGO' OR app_titular_arco(perfil_id) OR EXISTS (
    SELECT 1 FROM students s
    CROSS JOIN LATERAL (
      SELECT secuencia, decision, version FROM consentimientos_lopdp
      WHERE perfil_id = s.id AND autorizante_id = s.familia_id
        AND destinatario_id = s.familia_id AND finalidad = 'REGISTRO_ABC'
      ORDER BY secuencia DESC LIMIT 1
    ) base
    WHERE s.id = registros_crisis_abc.perfil_id
      AND base.decision = 'ACEPTAR' AND base.version IN ('1.0.0', '1.1.0')
      AND (s.familia_id = app_user_id() OR (
        SELECT decision = 'ACEPTAR' AND version = '1.1.0' AND secuencia > base.secuencia
        FROM consentimientos_lopdp
        WHERE perfil_id = s.id AND autorizante_id = s.familia_id AND destinatario_id = app_user_id()
          AND finalidad = CASE app_role()
            WHEN 'DOCENTE' THEN 'INTERVENCION'
            WHEN 'DECE_INCLUSION' THEN 'HISTORIAL'
          END
        ORDER BY secuencia DESC LIMIT 1
      ))
  ));

-- Permitir supresión ARCO de documentos vinculados incluso después de un retiro previo de HISTORIAL.
DROP POLICY IF EXISTS private_documents_historial ON private_documents;
CREATE POLICY private_documents_historial ON private_documents AS RESTRICTIVE
  USING (student_id IS NULL OR app_permiso_aula(student_id, false) OR app_titular_arco(student_id))
  WITH CHECK (student_id IS NULL OR app_permiso_aula(student_id, false));

-- Tablas dependientes: SELECT/DELETE exclusivamente cuando app.arco_student_id coincide con el perfil del titular.
DROP POLICY IF EXISTS diac_arco_select ON diac_validaciones;
DROP POLICY IF EXISTS diac_arco_delete ON diac_validaciones;
DROP POLICY IF EXISTS diac_arco_delete_restrict ON diac_validaciones;
CREATE POLICY diac_arco_select ON diac_validaciones FOR SELECT
  USING (institution_id = app_institution_id() AND app_titular_arco(nino_id));
CREATE POLICY diac_arco_delete ON diac_validaciones FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(nino_id));
CREATE POLICY diac_arco_delete_restrict ON diac_validaciones AS RESTRICTIVE FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(nino_id));

DROP POLICY IF EXISTS clinical_arco_select ON clinical_records;
DROP POLICY IF EXISTS clinical_arco_delete ON clinical_records;
CREATE POLICY clinical_arco_select ON clinical_records FOR SELECT
  USING (institution_id = app_institution_id() AND app_titular_arco(student_id));
CREATE POLICY clinical_arco_delete ON clinical_records FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(student_id));

DROP POLICY IF EXISTS guidelines_arco_select ON classroom_guidelines;
DROP POLICY IF EXISTS guidelines_arco_delete ON classroom_guidelines;
CREATE POLICY guidelines_arco_select ON classroom_guidelines FOR SELECT
  USING (institution_id = app_institution_id() AND app_titular_arco(student_id));
CREATE POLICY guidelines_arco_delete ON classroom_guidelines FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(student_id));

DROP POLICY IF EXISTS observaciones_arco_select ON observaciones_aula;
DROP POLICY IF EXISTS observaciones_arco_delete ON observaciones_aula;
DROP POLICY IF EXISTS observaciones_arco_delete_restrict ON observaciones_aula;
CREATE POLICY observaciones_arco_select ON observaciones_aula FOR SELECT
  USING (institution_id = app_institution_id() AND app_titular_arco(nino_id));
CREATE POLICY observaciones_arco_delete ON observaciones_aula FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(nino_id));
CREATE POLICY observaciones_arco_delete_restrict ON observaciones_aula AS RESTRICTIVE FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(nino_id));

DROP POLICY IF EXISTS private_documents_arco_select ON private_documents;
DROP POLICY IF EXISTS private_documents_arco_delete ON private_documents;
DROP POLICY IF EXISTS private_documents_arco_delete_restrict ON private_documents;
CREATE POLICY private_documents_arco_select ON private_documents FOR SELECT
  USING (institution_id = app_institution_id() AND student_id IS NOT NULL AND app_titular_arco(student_id));
CREATE POLICY private_documents_arco_delete ON private_documents FOR DELETE
  USING (institution_id = app_institution_id() AND student_id IS NOT NULL AND app_titular_arco(student_id));
CREATE POLICY private_documents_arco_delete_restrict ON private_documents AS RESTRICTIVE FOR DELETE
  USING (institution_id = app_institution_id() AND student_id IS NOT NULL AND app_titular_arco(student_id));

DROP POLICY IF EXISTS imported_map_arco_select ON imported_students_map;
DROP POLICY IF EXISTS imported_map_arco_delete ON imported_students_map;
DROP POLICY IF EXISTS imported_map_arco_delete_restrict ON imported_students_map;
CREATE POLICY imported_map_arco_select ON imported_students_map FOR SELECT
  USING (institution_id = app_institution_id() AND app_titular_arco(student_id));
CREATE POLICY imported_map_arco_delete ON imported_students_map FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(student_id));
CREATE POLICY imported_map_arco_delete_restrict ON imported_students_map AS RESTRICTIVE FOR DELETE
  USING (institution_id = app_institution_id() AND app_titular_arco(student_id));

-- Vista de propietario con FORCE RLS (mismo patrón que directory_teachers en 004_directorio.sql)
-- para encolar object_key opacos de MinIO pendientes tras una supresión ARCO sin ampliar el
-- permiso INSERT (institution_id) de DECE_INCLUSION sobre pending_document_uploads.
DROP POLICY IF EXISTS pending_document_arco_select ON pending_document_uploads;
DROP POLICY IF EXISTS pending_document_arco_insert ON pending_document_uploads;
CREATE POLICY pending_document_arco_select ON pending_document_uploads
  FOR SELECT TO CURRENT_USER
  USING (
    institution_id = app_institution_id()
    AND app_role() IN ('FAMILIA', 'REPRESENTANTE')
    AND app_is_member()
  );
CREATE POLICY pending_document_arco_insert ON pending_document_uploads
  FOR INSERT TO CURRENT_USER
  WITH CHECK (
    institution_id = app_institution_id()
    AND app_role() IN ('FAMILIA', 'REPRESENTANTE')
    AND app_is_member()
    AND object_key ~ '^inst/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND split_part(object_key, '/', 2) = app_institution_id()::text
  );

CREATE OR REPLACE VIEW arco_pending_cleanups
  WITH (security_barrier = true, check_option = cascaded) AS
  SELECT institution_id, object_key, created_at
  FROM pending_document_uploads
  WHERE institution_id = app_institution_id()
    AND app_role() IN ('FAMILIA', 'REPRESENTANTE')
    AND app_is_member()
    AND object_key ~ '^inst/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND split_part(object_key, '/', 2) = app_institution_id()::text;
