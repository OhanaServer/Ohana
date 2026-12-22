-- Incorporar las cuentas y perfiles de v1 sin duplicar identidades ni cambiar sus UUID.
CREATE TABLE institutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
);

CREATE TABLE courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES institutions(id),
  name text NOT NULL,
  age_segment text NOT NULL CHECK (age_segment IN ('INFANTIL','ADOLESCENTE')),
  intake boolean NOT NULL DEFAULT false,
  UNIQUE (institution_id, id)
);
CREATE UNIQUE INDEX one_intake_per_institution ON courses (institution_id) WHERE intake;

-- v1 no solicitaba institución ni curso. Solo se agrupan aquí los datos de esa versión.
INSERT INTO institutions (id, name) VALUES ('00000000-0000-4000-8000-000000000001', 'Ohana v1');
INSERT INTO courses (id, institution_id, name, age_segment, intake)
VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001',
        'Ingreso v1', 'INFANTIL', true);

ALTER TABLE usuarios RENAME TO users;
ALTER TABLE users RENAME COLUMN rol TO role;
ALTER TABLE users
  DROP CONSTRAINT usuarios_rol_check,
  DROP CONSTRAINT usuarios_correo_key,
  ADD COLUMN institution_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES institutions(id),
  ADD CHECK (role IN ('FAMILIA','PSICOLOGO','DOCENTE','REPRESENTANTE','DECE_INCLUSION')),
  ADD UNIQUE (institution_id, correo),
  ADD UNIQUE (institution_id, id),
  ADD UNIQUE (institution_id, id, role);

ALTER TABLE perfiles_ninos RENAME TO students;
ALTER TABLE students
  DROP CONSTRAINT perfiles_ninos_familia_id_fkey,
  DROP CONSTRAINT perfiles_ninos_edad_check,
  ADD CHECK (edad >= 0),
  ADD COLUMN institution_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES institutions(id),
  ADD COLUMN course_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000002',
  ADD UNIQUE (institution_id, id),
  ADD FOREIGN KEY (institution_id, course_id) REFERENCES courses(institution_id, id),
  ADD FOREIGN KEY (institution_id, familia_id) REFERENCES users(institution_id, id);
ALTER TABLE students ALTER COLUMN course_id DROP DEFAULT;
CREATE INDEX students_course_idx ON students (institution_id, course_id);

CREATE TABLE teacher_assignments (
  institution_id uuid NOT NULL REFERENCES institutions(id),
  teacher_id uuid NOT NULL,
  teacher_role text NOT NULL DEFAULT 'DOCENTE' CHECK (teacher_role = 'DOCENTE'),
  course_id uuid NOT NULL,
  subject text NOT NULL CHECK (btrim(subject) <> ''),
  PRIMARY KEY (institution_id, teacher_id, course_id, subject),
  FOREIGN KEY (institution_id, teacher_id, teacher_role) REFERENCES users(institution_id, id, role),
  FOREIGN KEY (institution_id, course_id) REFERENCES courses(institution_id, id)
);

CREATE TABLE clinical_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES institutions(id),
  student_id uuid NOT NULL,
  notes text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (institution_id, student_id) REFERENCES students(institution_id, id)
);
CREATE INDEX clinical_student_idx ON clinical_records (institution_id, student_id);

CREATE TABLE classroom_guidelines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL REFERENCES institutions(id),
  student_id uuid NOT NULL,
  subject text,
  guidance text NOT NULL,
  authorized boolean NOT NULL DEFAULT false,
  FOREIGN KEY (institution_id, student_id) REFERENCES students(institution_id, id)
);
CREATE INDEX guidelines_student_idx ON classroom_guidelines (institution_id, student_id);

ALTER TABLE sesiones
  DROP CONSTRAINT sesiones_usuario_id_fkey,
  ADD COLUMN institution_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  ADD FOREIGN KEY (institution_id, usuario_id) REFERENCES users(institution_id, id);

ALTER TABLE consentimientos_lopdp
  DROP CONSTRAINT consentimientos_lopdp_perfil_id_fkey,
  DROP CONSTRAINT consentimientos_lopdp_autorizante_id_fkey,
  DROP CONSTRAINT consentimientos_lopdp_destinatario_id_fkey,
  ADD COLUMN institution_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  ADD FOREIGN KEY (institution_id, perfil_id) REFERENCES students(institution_id, id),
  ADD FOREIGN KEY (institution_id, autorizante_id) REFERENCES users(institution_id, id),
  ADD FOREIGN KEY (institution_id, destinatario_id) REFERENCES users(institution_id, id);

ALTER TABLE registros_crisis_abc
  DROP CONSTRAINT registros_crisis_abc_perfil_id_fkey,
  DROP CONSTRAINT registros_crisis_abc_autor_id_fkey,
  DROP COLUMN video_object_key,
  ADD COLUMN institution_id uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  ADD FOREIGN KEY (institution_id, perfil_id) REFERENCES students(institution_id, id),
  ADD FOREIGN KEY (institution_id, autor_id) REFERENCES users(institution_id, id);

-- Los valores de transición nunca son defaults de escritura de la aplicación.
ALTER TABLE users ALTER COLUMN institution_id SET DEFAULT nullif(current_setting('app.current_institution_id', true),'')::uuid;
ALTER TABLE students ALTER COLUMN institution_id SET DEFAULT nullif(current_setting('app.current_institution_id', true),'')::uuid;
ALTER TABLE sesiones ALTER COLUMN institution_id SET DEFAULT nullif(current_setting('app.current_institution_id', true),'')::uuid;
ALTER TABLE consentimientos_lopdp ALTER COLUMN institution_id SET DEFAULT nullif(current_setting('app.current_institution_id', true),'')::uuid;
ALTER TABLE registros_crisis_abc ALTER COLUMN institution_id SET DEFAULT nullif(current_setting('app.current_institution_id', true),'')::uuid;
