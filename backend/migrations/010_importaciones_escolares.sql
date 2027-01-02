-- Permitir importar estudiantes antes de vincular la cuenta de familia o representante.
-- RLS falla cerrado: familia_id NULL nunca coincide con un usuario FAMILIA/REPRESENTANTE
-- ni habilita consentimientos_lopdp o app_psychologist_consent hasta vincular un titular.
ALTER TABLE students ALTER COLUMN familia_id DROP NOT NULL;

CREATE TABLE IF NOT EXISTS student_imports (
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

CREATE TABLE IF NOT EXISTS imported_students_map (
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
CREATE INDEX IF NOT EXISTS imported_students_import_idx ON imported_students_map (institution_id, import_id);

ALTER TABLE student_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_imports FORCE ROW LEVEL SECURITY;
ALTER TABLE imported_students_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE imported_students_map FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS student_imports_dece ON student_imports;
DROP POLICY IF EXISTS imported_students_dece ON imported_students_map;
DROP POLICY IF EXISTS import_family_lookup ON users;

-- Solo DECE_INCLUSION gestiona los lotes de importación escolar de su propia institución.
CREATE POLICY student_imports_dece ON student_imports
  USING (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member())
  WITH CHECK (institution_id = app_institution_id() AND created_by = app_user_id()
    AND app_role() = 'DECE_INCLUSION' AND app_is_member());

CREATE POLICY imported_students_dece ON imported_students_map
  USING (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member())
  WITH CHECK (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member());

-- Política exclusiva del propietario (SECURITY DEFINER) para validar familias en lote sin abrir users al rol de la API.
-- No llama a app_is_member() aquí para evitar recursión sobre users; esa verificación vive en app_valid_family_ids.
CREATE POLICY import_family_lookup ON users FOR SELECT TO CURRENT_USER
  USING (institution_id = app_institution_id()
    AND role IN ('FAMILIA', 'REPRESENTANTE')
    AND app_role() = 'DECE_INCLUSION');

-- Cuerpo SQL estándar (BEGIN ATOMIC) vinculado al esquema al crearse, seguro con search_path restringido.
-- Devuelve únicamente los UUID válidos de familias/representantes de la institución en una sola consulta.
CREATE OR REPLACE FUNCTION app_valid_family_ids(ids uuid[])
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT u.id
  FROM users u
  WHERE app_role() = 'DECE_INCLUSION'
    AND app_is_member()
    AND u.institution_id = app_institution_id()
    AND u.role IN ('FAMILIA', 'REPRESENTANTE')
    AND u.id = ANY(ids);
END;
REVOKE ALL ON FUNCTION app_valid_family_ids(uuid[]) FROM PUBLIC;
