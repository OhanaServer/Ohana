-- El operador puede aprovisionar un nombre visible en el directorio. Las cuentas
-- anteriores conservan NULL. Nunca se usa el correo de acceso como sustituto.
ALTER TABLE users ADD COLUMN display_name text CHECK (btrim(display_name) <> '');

-- La vista lee como propietario. Con FORCE RLS necesita su propia política,
-- separada de user_read para no dar al rol de la API acceso a claves ni correos.
CREATE POLICY directory_teacher_read ON users FOR SELECT TO CURRENT_USER
  USING (institution_id = app_institution_id() AND role = 'DOCENTE'
    AND app_role() = 'DECE_INCLUSION');

CREATE VIEW directory_teachers WITH (security_barrier = true) AS
  SELECT id, display_name
  FROM users
  WHERE institution_id = app_institution_id() AND role = 'DOCENTE'
    AND app_role() = 'DECE_INCLUSION' AND app_is_member();
