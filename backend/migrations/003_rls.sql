-- El contexto es local a la transacción. Un valor ausente o vacío no concede acceso.
CREATE OR REPLACE FUNCTION app_institution_id() RETURNS uuid LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.current_institution_id', true), '')::uuid;
CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.current_user_id', true), '')::uuid;
CREATE OR REPLACE FUNCTION app_role() RETURNS text LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.current_role', true), '');
CREATE OR REPLACE FUNCTION app_session_hash() RETURNS text LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.session_hash', true), '');
CREATE OR REPLACE FUNCTION app_login_email() RETURNS text LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.login_email', true), '');

ALTER TABLE users ALTER COLUMN institution_id SET DEFAULT app_institution_id();
ALTER TABLE students ALTER COLUMN institution_id SET DEFAULT app_institution_id();
ALTER TABLE sesiones ALTER COLUMN institution_id SET DEFAULT app_institution_id();
ALTER TABLE consentimientos_lopdp ALTER COLUMN institution_id SET DEFAULT app_institution_id();
ALTER TABLE registros_crisis_abc ALTER COLUMN institution_id SET DEFAULT app_institution_id();

ALTER TABLE institutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE institutions FORCE ROW LEVEL SECURITY;
ALTER TABLE courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE courses FORCE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE sesiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE sesiones FORCE ROW LEVEL SECURITY;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE students FORCE ROW LEVEL SECURITY;
ALTER TABLE teacher_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE teacher_assignments FORCE ROW LEVEL SECURITY;
ALTER TABLE clinical_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical_records FORCE ROW LEVEL SECURITY;
ALTER TABLE classroom_guidelines ENABLE ROW LEVEL SECURITY;
ALTER TABLE classroom_guidelines FORCE ROW LEVEL SECURITY;
ALTER TABLE consentimientos_lopdp ENABLE ROW LEVEL SECURITY;
ALTER TABLE consentimientos_lopdp FORCE ROW LEVEL SECURITY;
ALTER TABLE registros_crisis_abc ENABLE ROW LEVEL SECURITY;
ALTER TABLE registros_crisis_abc FORCE ROW LEVEL SECURITY;

-- Reemplazar las políticas previas en el mismo lote transaccional de la migración.
DROP POLICY IF EXISTS institution_read ON institutions;
DROP POLICY IF EXISTS course_read ON courses;
DROP POLICY IF EXISTS user_read ON users;
DROP POLICY IF EXISTS public_registration ON users;
DROP POLICY IF EXISTS session_tenant ON sesiones;
DROP POLICY IF EXISTS session_insert ON sesiones;
DROP POLICY IF EXISTS session_delete ON sesiones;
DROP POLICY IF EXISTS session_cleanup ON sesiones;
DROP POLICY IF EXISTS own_assignments ON teacher_assignments;
DROP POLICY IF EXISTS student_tenant ON students;
DROP POLICY IF EXISTS consent_lookup ON consentimientos_lopdp;
DROP POLICY IF EXISTS consent_tenant ON consentimientos_lopdp;
DROP POLICY IF EXISTS episode_tenant ON registros_crisis_abc;
DROP POLICY IF EXISTS clinical_dece_only ON clinical_records;
DROP POLICY IF EXISTS guidelines_dece ON classroom_guidelines;
DROP POLICY IF EXISTS guidelines_assigned ON classroom_guidelines;

CREATE POLICY institution_read ON institutions FOR SELECT
  USING (id = app_institution_id());

CREATE POLICY course_read ON courses FOR SELECT
  USING (institution_id = app_institution_id());

CREATE POLICY user_read ON users FOR SELECT
  USING (institution_id = app_institution_id() AND (
    (id = app_user_id() AND role = app_role())
    OR id = nullif(current_setting('app.lookup_user_id', true), '')::uuid
    OR correo = app_login_email()
    OR EXISTS (SELECT 1 FROM sesiones s WHERE s.usuario_id = users.id
      AND s.institution_id = users.institution_id AND s.huella = app_session_hash() AND s.vence > now())
  ));

CREATE POLICY public_registration ON users FOR INSERT
  WITH CHECK (institution_id = app_institution_id()
    AND correo = app_login_email() AND role = 'FAMILIA');

CREATE POLICY session_tenant ON sesiones FOR SELECT
  USING (institution_id = app_institution_id() AND huella = app_session_hash() AND vence > now());
CREATE POLICY session_insert ON sesiones FOR INSERT
  WITH CHECK (institution_id = app_institution_id() AND huella = app_session_hash() AND vence > now());
CREATE POLICY session_delete ON sesiones FOR DELETE
  USING (institution_id = app_institution_id() AND huella = app_session_hash());
-- La limpieza global corresponde al propietario de mantenimiento, nunca al rol de la API.
CREATE POLICY session_cleanup ON sesiones FOR DELETE TO CURRENT_USER
  USING (vence <= now());

CREATE OR REPLACE FUNCTION app_is_member() RETURNS boolean LANGUAGE sql STABLE
  RETURN EXISTS (SELECT 1 FROM users u WHERE u.institution_id = app_institution_id()
    AND u.id = app_user_id() AND u.role = app_role());

CREATE POLICY own_assignments ON teacher_assignments FOR SELECT
  USING (institution_id = app_institution_id() AND teacher_id = app_user_id()
    AND app_role() = 'DOCENTE' AND app_is_member());

-- Solo el propietario de la función lee las decisiones sin volver a consultar students.
-- El migrador restringe consent_tenant al rol de la API dentro de esta misma transacción.
CREATE POLICY consent_lookup ON consentimientos_lopdp FOR SELECT TO CURRENT_USER
  USING (institution_id = app_institution_id() AND app_role() = 'PSICOLOGO'
    AND (finalidad = 'REGISTRO_ABC' OR destinatario_id = app_user_id()));

-- El cuerpo SQL se vincula al esquema durante CREATE FUNCTION. No acepta un actor
-- ni una institución del llamador y devuelve únicamente un permiso booleano.
CREATE OR REPLACE FUNCTION app_psychologist_consent(perfil uuid, titular uuid, uso text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
RETURN app_role() = 'PSICOLOGO' AND app_is_member() AND EXISTS (
  WITH ultimas AS (
    SELECT DISTINCT ON (destinatario_id, finalidad)
      destinatario_id, finalidad, decision, version, secuencia
    FROM consentimientos_lopdp
    WHERE institution_id = app_institution_id() AND perfil_id = perfil AND autorizante_id = titular
      AND ((destinatario_id = titular AND finalidad = 'REGISTRO_ABC')
        OR (destinatario_id = app_user_id() AND finalidad IN ('INTERVENCION','HISTORIAL')))
    ORDER BY destinatario_id, finalidad, secuencia DESC
  )
  SELECT 1 FROM ultimas base JOIN ultimas permiso ON permiso.secuencia > base.secuencia
  WHERE base.finalidad = 'REGISTRO_ABC' AND base.decision = 'ACEPTAR' AND base.version IN ('1.0.0', '1.1.0')
    AND permiso.destinatario_id = app_user_id() AND permiso.decision = 'ACEPTAR'
    AND permiso.version = '1.1.0' AND (uso IS NULL OR permiso.finalidad = uso)
);
REVOKE ALL ON FUNCTION app_psychologist_consent(uuid, uuid, text) FROM PUBLIC;

-- La visibilidad del estudiante es la raíz de los permisos de episodios y constancias.
CREATE POLICY student_tenant ON students
  USING (institution_id = app_institution_id() AND app_is_member() AND (
    app_role() = 'DECE_INCLUSION'
    OR (app_role() IN ('FAMILIA','REPRESENTANTE') AND familia_id = app_user_id())
    OR (app_role() = 'DOCENTE' AND EXISTS (
      SELECT 1 FROM teacher_assignments a WHERE a.institution_id = students.institution_id
        AND a.course_id = students.course_id AND a.teacher_id = app_user_id()))
    OR (app_role() = 'PSICOLOGO' AND app_psychologist_consent(id, familia_id))
  ))
  WITH CHECK (institution_id = app_institution_id() AND app_is_member()
    AND (app_role() = 'DECE_INCLUSION'
      OR (app_role() IN ('FAMILIA','REPRESENTANTE') AND familia_id = app_user_id())));

CREATE POLICY consent_tenant ON consentimientos_lopdp
  USING (institution_id = app_institution_id() AND EXISTS (
    SELECT 1 FROM students s WHERE s.id = consentimientos_lopdp.perfil_id
      AND s.institution_id = consentimientos_lopdp.institution_id))
  WITH CHECK (institution_id = app_institution_id()
    AND app_role() IN ('FAMILIA','REPRESENTANTE') AND autorizante_id = app_user_id()
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = consentimientos_lopdp.perfil_id
      AND s.institution_id = consentimientos_lopdp.institution_id
      AND s.familia_id = consentimientos_lopdp.autorizante_id));

CREATE POLICY episode_tenant ON registros_crisis_abc
  USING (institution_id = app_institution_id() AND EXISTS (
    SELECT 1 FROM students s WHERE s.id = registros_crisis_abc.perfil_id
      AND s.institution_id = registros_crisis_abc.institution_id))
  WITH CHECK (institution_id = app_institution_id() AND autor_id = app_user_id()
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = registros_crisis_abc.perfil_id
      AND s.institution_id = registros_crisis_abc.institution_id
      AND (app_role() <> 'PSICOLOGO' OR app_psychologist_consent(s.id, s.familia_id, 'INTERVENCION'))));

CREATE POLICY clinical_dece_only ON clinical_records
  USING (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member());

CREATE POLICY guidelines_dece ON classroom_guidelines
  USING (institution_id = app_institution_id() AND app_role() = 'DECE_INCLUSION' AND app_is_member());

CREATE POLICY guidelines_assigned ON classroom_guidelines FOR SELECT
  USING (institution_id = app_institution_id() AND authorized AND app_role() = 'DOCENTE'
    AND EXISTS (
      SELECT 1 FROM students s JOIN teacher_assignments a
        ON a.institution_id = s.institution_id AND a.course_id = s.course_id
      WHERE s.institution_id = classroom_guidelines.institution_id
        AND s.id = classroom_guidelines.student_id AND a.teacher_id = app_user_id()
        AND (classroom_guidelines.subject IS NULL OR a.subject = classroom_guidelines.subject)
    ));
