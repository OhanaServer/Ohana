-- El contexto se establece dentro de BEGIN, en la misma conexión que ejecuta el caso de uso.
-- Sin contexto, current_setting(..., true) devuelve NULL o una cadena vacía tras la transacción.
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

-- Los datos de referencia y las asignaciones se aprovisionan fuera de la API pública.
CREATE POLICY institution_read ON institutions FOR SELECT
  USING (id = nullif(current_setting('app.current_institution_id', true),'')::uuid);

CREATE POLICY course_read ON courses FOR SELECT
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid);

CREATE POLICY user_read ON users FOR SELECT
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND (
      (id = nullif(current_setting('app.current_user_id', true),'')::uuid
       AND role = current_setting('app.current_role', true))
      OR id = nullif(current_setting('app.lookup_user_id', true),'')::uuid
      OR correo = nullif(current_setting('app.login_email', true),'')
      OR EXISTS (SELECT 1 FROM sesiones s WHERE s.usuario_id = users.id
        AND s.huella = current_setting('app.session_hash', true) AND s.vence > now())
    ));
CREATE POLICY public_registration ON users FOR INSERT
  WITH CHECK (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND correo = current_setting('app.login_email', true)
    AND role IN ('FAMILIA','DOCENTE','PSICOLOGO'));

CREATE POLICY session_tenant ON sesiones
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND (huella = current_setting('app.session_hash', true) OR vence <= now()))
  WITH CHECK (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND huella = current_setting('app.session_hash', true));

-- Las operaciones de perfil, consentimiento y ABC validan también la pertenencia del actor.
-- El servicio valida finalidad y consentimiento dentro de la misma transacción.
CREATE POLICY student_tenant ON students
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND EXISTS (SELECT 1 FROM users u WHERE u.institution_id = students.institution_id
      AND u.id = nullif(current_setting('app.current_user_id', true),'')::uuid
      AND u.role = current_setting('app.current_role', true)))
  WITH CHECK (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND familia_id = nullif(current_setting('app.current_user_id', true),'')::uuid
    AND current_setting('app.current_role', true) = 'FAMILIA'
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = students.familia_id AND u.role = 'FAMILIA'));

CREATE POLICY consent_tenant ON consentimientos_lopdp
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND EXISTS (SELECT 1 FROM users u WHERE u.institution_id = consentimientos_lopdp.institution_id
      AND u.id = nullif(current_setting('app.current_user_id', true),'')::uuid
      AND u.role = current_setting('app.current_role', true)))
  WITH CHECK (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND autorizante_id = nullif(current_setting('app.current_user_id', true),'')::uuid
    AND EXISTS (SELECT 1 FROM students s WHERE s.id = consentimientos_lopdp.perfil_id
      AND s.familia_id = consentimientos_lopdp.autorizante_id));

CREATE POLICY episode_tenant ON registros_crisis_abc
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND EXISTS (SELECT 1 FROM users u WHERE u.institution_id = registros_crisis_abc.institution_id
      AND u.id = nullif(current_setting('app.current_user_id', true),'')::uuid
      AND u.role = current_setting('app.current_role', true)))
  WITH CHECK (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND autor_id = nullif(current_setting('app.current_user_id', true),'')::uuid
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = registros_crisis_abc.autor_id
      AND u.role = current_setting('app.current_role', true)));

CREATE POLICY own_assignments ON teacher_assignments FOR SELECT
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND teacher_id = nullif(current_setting('app.current_user_id', true),'')::uuid
    AND current_setting('app.current_role', true) = 'DOCENTE');

-- Para ALL, PostgreSQL aplica USING también como WITH CHECK si se omite este último.
-- El rol declarado debe coincidir con la cuenta institucional persistida.
CREATE POLICY clinical_dece_only ON clinical_records
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND current_setting('app.current_role', true) = 'DECE_INCLUSION'
    AND EXISTS (SELECT 1 FROM users u WHERE u.institution_id = clinical_records.institution_id
      AND u.id = nullif(current_setting('app.current_user_id', true),'')::uuid AND u.role = 'DECE_INCLUSION'));

CREATE POLICY guidelines_dece ON classroom_guidelines
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND current_setting('app.current_role', true) = 'DECE_INCLUSION'
    AND EXISTS (SELECT 1 FROM users u WHERE u.institution_id = classroom_guidelines.institution_id
      AND u.id = nullif(current_setting('app.current_user_id', true),'')::uuid AND u.role = 'DECE_INCLUSION'));

CREATE POLICY guidelines_assigned ON classroom_guidelines FOR SELECT
  USING (institution_id = nullif(current_setting('app.current_institution_id', true),'')::uuid
    AND authorized AND current_setting('app.current_role', true) = 'DOCENTE'
    AND EXISTS (
      SELECT 1 FROM students s JOIN teacher_assignments a
        ON a.institution_id = s.institution_id AND a.course_id = s.course_id
      WHERE s.institution_id = classroom_guidelines.institution_id
        AND s.id = classroom_guidelines.student_id
        AND a.teacher_id = nullif(current_setting('app.current_user_id', true),'')::uuid
        AND (classroom_guidelines.subject IS NULL OR a.subject = classroom_guidelines.subject)
    ));
