-- Se suma a las políticas de OH-43, sin sustituir los controles de institución,
-- pertenencia, rol ni autor. Para DECE, app_permiso_aula exige HISTORIAL del
-- destinatario actual posterior al último REGISTRO_ABC vigente.
DROP POLICY IF EXISTS private_documents_historial ON private_documents;
CREATE POLICY private_documents_historial ON private_documents AS RESTRICTIVE
  USING (student_id IS NULL OR app_permiso_aula(student_id, false))
  WITH CHECK (student_id IS NULL OR app_permiso_aula(student_id, false));

-- Reserva recuperable antes del PUT. Nunca contiene binarios, estudiante ni autor.
-- Solo PostgreSQL genera la clave para que no se pueda poner en limpieza una clave elegida.
CREATE TABLE IF NOT EXISTS pending_document_uploads (
  institution_id uuid NOT NULL DEFAULT app_institution_id() REFERENCES institutions(id),
  object_key text PRIMARY KEY DEFAULT ('inst/' || app_institution_id()::text || '/' || gen_random_uuid()::text),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS pending_document_uploads_age_idx
  ON pending_document_uploads (institution_id, created_at);

ALTER TABLE pending_document_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_document_uploads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pending_document_tenant ON pending_document_uploads;
CREATE POLICY pending_document_tenant ON pending_document_uploads
  USING (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member());
