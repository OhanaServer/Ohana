-- Permitir importar estudiantes antes de vincular la cuenta de familia o representante.
-- RLS falla cerrado: familia_id NULL nunca coincide con un usuario FAMILIA/REPRESENTANTE
-- ni habilita consentimientos_lopdp o app_psychologist_consent hasta vincular un titular.
ALTER TABLE students ALTER COLUMN familia_id DROP NOT NULL;

CREATE TABLE student_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL DEFAULT app_institution_id() REFERENCES institutions(id),
  idempotency_key text NOT NULL CHECK (btrim(idempotency_key) <> '' AND char_length(idempotency_key) <= 128),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL,
  accepted_count integer NOT NULL CHECK (accepted_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (institution_id, idempotency_key),
  UNIQUE (institution_id, id),
  FOREIGN KEY (institution_id, created_by) REFERENCES users(institution_id, id)
);

CREATE TABLE imported_students_map (
  institution_id uuid NOT NULL DEFAULT app_institution_id() REFERENCES institutions(id),
  external_key text NOT NULL CHECK (btrim(external_key) <> '' AND char_length(external_key) <= 120),
  student_id uuid NOT NULL,
  import_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institution_id, external_key),
  UNIQUE (institution_id, student_id),
  FOREIGN KEY (institution_id, student_id) REFERENCES students(institution_id, id),
  FOREIGN KEY (institution_id, import_id) REFERENCES student_imports(institution_id, id)
);
CREATE INDEX imported_students_import_idx ON imported_students_map (institution_id, import_id);

ALTER TABLE student_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_imports FORCE ROW LEVEL SECURITY;
ALTER TABLE imported_students_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE imported_students_map FORCE ROW LEVEL SECURITY;

-- Solo DECE_INCLUSION gestiona los lotes de importación escolar de su propia institución.
CREATE POLICY student_imports_dece ON student_imports
  USING (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member())
  WITH CHECK (institution_id = app_institution_id() AND created_by = app_user_id()
    AND app_role() = 'DECE_INCLUSION' AND app_is_member());

CREATE POLICY imported_students_dece ON imported_students_map
  USING (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member())
  WITH CHECK (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member());
