-- Referencias mínimas de documentos privados almacenados en MinIO (SSE-S3 AES-256).
-- Sin contenido binario, sin URLs públicas y sin nombres de archivo originales.
-- Se excluyen explícitamente audio de crisis y grabaciones de menores.
CREATE TABLE IF NOT EXISTS private_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL DEFAULT app_institution_id() REFERENCES institutions(id),
  student_id uuid,
  object_key text NOT NULL UNIQUE CHECK (
    object_key ~ '^inst/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND split_part(object_key, '/', 2) = institution_id::text
  ),
  content_type text NOT NULL CHECK (content_type IN (
    'application/pdf',
    'text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES students(institution_id, id),
  FOREIGN KEY (institution_id, uploaded_by) REFERENCES users(institution_id, id)
);
CREATE INDEX IF NOT EXISTS private_documents_inst_idx ON private_documents (institution_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS private_documents_student_idx ON private_documents (institution_id, student_id)
  WHERE student_id IS NOT NULL;

ALTER TABLE private_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_documents FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS private_documents_read ON private_documents;
DROP POLICY IF EXISTS private_documents_insert ON private_documents;

-- DECE_INCLUSION accede a documentos de su institución. PSICOLOGO solo accede a documentos vinculados
-- a un estudiante con consentimiento vigente específico de HISTORIAL (no basta solo INTERVENCION).
-- Ninguna otra institución, docente ni familia puede leer ni registrar documentos privados.
CREATE POLICY private_documents_read ON private_documents FOR SELECT
  USING (institution_id = app_institution_id() AND app_is_member() AND (
    app_role() = 'DECE_INCLUSION'
    OR (app_role() = 'PSICOLOGO' AND student_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM students s
      WHERE s.institution_id = private_documents.institution_id
        AND s.id = private_documents.student_id
        AND app_psychologist_consent(s.id, s.familia_id, 'HISTORIAL')
    ))
  ));

CREATE POLICY private_documents_insert ON private_documents FOR INSERT
  WITH CHECK (institution_id = app_institution_id() AND uploaded_by = app_user_id() AND app_is_member() AND (
    app_role() = 'DECE_INCLUSION'
    OR (app_role() = 'PSICOLOGO' AND student_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM students s
      WHERE s.institution_id = private_documents.institution_id
        AND s.id = private_documents.student_id
        AND app_psychologist_consent(s.id, s.familia_id, 'HISTORIAL')
    ))
  ));
