import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { z } from 'zod';
import { iniciar } from '../src/main';
import { migrar } from '../src/migrate';
import { CatalogoLocal } from '../src/repositories/catalogo.local';
import { PgArco } from '../src/repositories/arco.repository';
import { PgCrisis } from '../src/repositories/crisis.repository';
import { PgDocumentos } from '../src/repositories/documentos.repository';
import { conContexto, type ActorInstitucional } from '../src/repositories/database';
import { PgPerfiles } from '../src/repositories/perfiles.repository';
import { postgres } from './postgres';
import { claveDePrueba } from './entorno';
import { aviso } from '../src/services/perfiles.service';

claveDePrueba();

const tablas = ['institutions', 'courses', 'students', 'users', 'teacher_assignments',
  'clinical_records', 'classroom_guidelines'];
const protegidas = [...tablas, 'registros_crisis_abc', 'sesiones', 'consentimientos_lopdp',
  'observaciones_aula', 'diac_validaciones',
  'private_documents', 'pending_document_uploads', 'student_imports', 'imported_students_map',
  'audit_logs'];

function institucion() {
  return {
    id: randomUUID(), curso: randomUUID(), otroCurso: randomUUID(), estudiante: randomUUID(),
    otroEstudiante: randomUUID(), docente: { id: randomUUID(), rol: 'DOCENTE' as const },
    sinCurso: { id: randomUUID(), rol: 'DOCENTE' as const },
    dece: { id: randomUUID(), rol: 'DECE_INCLUSION' as const },
    familia: { id: randomUUID(), rol: 'FAMILIA' as const },
    otraFamilia: { id: randomUUID(), rol: 'FAMILIA' as const },
    externo: { id: randomUUID(), rol: 'PSICOLOGO' as const },
  };
}

const a = institucion();
const b = institucion();
let db: Awaited<ReturnType<typeof postgres>>;
let admin: Pool;
let app: Pool;

async function sembrar(i: typeof a) {
  await admin.query("INSERT INTO institutions (id,name) VALUES ($1,'Prueba')", [i.id]);
  await admin.query(`INSERT INTO courses (institution_id,id,name,age_segment,intake)
    VALUES ($1,$2,'Inicial','INFANTIL',true), ($1,$3,'Superior','ADOLESCENTE',false)`,
  [i.id, i.curso, i.otroCurso]);
  for (const actor of [i.familia, i.otraFamilia, i.docente, i.sinCurso, i.dece, i.externo]) {
    await admin.query(`INSERT INTO users (institution_id,id,role,correo,clave)
      VALUES ($1,$2,$3,$4,'ficticia')`, [i.id, actor.id, actor.rol, actor.id + '@example.test']);
  }
  await admin.query(`INSERT INTO students (institution_id,id,course_id,alias,edad,familia_id)
    VALUES ($1,$2,$3,'Sol',5,$4), ($1,$5,$6,'Luna',14,$7)`,
  [i.id, i.estudiante, i.curso, i.familia.id, i.otroEstudiante, i.otroCurso, i.otraFamilia.id]);
  await admin.query(`INSERT INTO teacher_assignments (institution_id,course_id,teacher_id,subject)
    VALUES ($1,$2,$3,'Arte'), ($1,$2,$3,'Lengua')`, [i.id, i.curso, i.docente.id]);
  await admin.query(`INSERT INTO clinical_records (institution_id,student_id,notes)
    VALUES ($1,$2,'Nota sintética')`, [i.id, i.estudiante]);
  await admin.query(`INSERT INTO classroom_guidelines (institution_id,student_id,subject,guidance,authorized)
    VALUES ($1,$2,'Arte','Mostrar una imagen',true), ($1,$2,NULL,'Dar tiempo',true),
           ($1,$2,'Arte','Revocada',false), ($1,$2,'Música','Otra materia',true),
           ($1,$3,'Arte','Otro curso',true)`, [i.id, i.estudiante, i.otroEstudiante]);
  await admin.query(`INSERT INTO consentimientos_lopdp
    (institution_id,perfil_id,autorizante_id,destinatario_id,finalidad,decision,version)
    SELECT institution_id,id,familia_id,familia_id,'REGISTRO_ABC','ACEPTAR','1.0.0'
    FROM students WHERE institution_id=$1`, [i.id]);
  // Para aislar la asignación al curso, ambos docentes tienen la misma delegación.
  await admin.query(`INSERT INTO consentimientos_lopdp
    (institution_id,perfil_id,autorizante_id,destinatario_id,finalidad,decision,version)
    SELECT s.institution_id,s.id,s.familia_id,u.id,
      CASE u.role WHEN 'DOCENTE' THEN 'INTERVENCION' ELSE 'HISTORIAL' END,'ACEPTAR',$2
    FROM students s JOIN users u ON u.institution_id=s.institution_id
    WHERE s.institution_id=$1 AND u.role IN ('DOCENTE','DECE_INCLUSION')`, [i.id, aviso.version]);
  await admin.query(`INSERT INTO registros_crisis_abc
    (institution_id,perfil_id,autor_id,antecedente,conducta,consecuencia,tecnica,efectividad)
    SELECT institution_id,id,familia_id,'RUIDO','LLANTO','PAUSA','CIRCULO','SI'
    FROM students WHERE institution_id=$1`, [i.id]);
}

function sesion<T>(i: typeof a, actor: ActorInstitucional, fn: (client: PoolClient) => Promise<T>) {
  return conContexto(app, { institucion: i.id, actor }, fn);
}

before(async () => {
  db = await postgres();
  admin = new Pool({ connectionString: db.url });
  // Un solo cliente físico permite detectar si un contexto se filtra al siguiente uso.
  app = new Pool({ connectionString: db.appUrl, max: 1 });
  await assert.rejects(migrar(db.url, 'inexistente_' + randomUUID()), /rol de aplicación/);
  const revertido = await admin.query("SELECT to_regclass('institutions') AS tabla, to_regclass('migraciones') AS registro");
  assert.deepEqual(revertido.rows, [{ tabla: null, registro: null }]);
  console.log('Rollback del lote fallido verificado en base vacía');
  await migrar(db.url, db.rol);
  await migrar(db.url, db.rol);
  await sembrar(a);
  await sembrar(b);
});

after(async () => {
  await app?.end();
  await admin?.end();
  await db?.stop();
});

void test('OH-10 G1 | migraciones repetibles, RLS, claves compuestas y asignaciones N:M únicas', async () => {
  const registro = await admin.query<{ archivo: string; revision: number }>(
    'SELECT archivo,revision FROM migraciones ORDER BY archivo');
  assert.deepEqual(registro.rows.map(r => r.archivo),
    ['001_core.sql','002_institutions.sql','003_rls.sql','004_directorio.sql','005_cierre.sql',
      '006_analisis_local.sql','007_analisis_externo.sql','008_aula_diac.sql',
      '009_documentos_privados.sql','010_importaciones_escolares.sql','011_documentos_historial.sql',
      '012_audit_logs_arco.sql']);
  assert.deepEqual(registro.rows.map(r => r.revision), [1, 1, 3, 1, 1, 1, 1, 1, 4, 2, 1, 1]);
  console.log('Migraciones aplicadas dos veces sin duplicados', registro.rows.map(r => r.archivo).join(', '));
  const activas = await admin.query<{ relname: string }>(
    `SELECT relname FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relkind='r'
       AND relrowsecurity AND relforcerowsecurity`);
  assert.deepEqual(activas.rows.map(r => r.relname).sort(), [...protegidas].sort());
  const fks = await admin.query(`SELECT 1 FROM pg_constraint WHERE connamespace=current_schema()::regnamespace
    AND contype='f' AND NOT convalidated`);
  assert.equal(fks.rowCount, 0);
  await assert.rejects(admin.query(`INSERT INTO courses (institution_id,name,age_segment)
    VALUES ($1,'Prueba','INDEFINIDO')`, [a.id]), { code: '23514' });
  await assert.rejects(admin.query('UPDATE students SET course_id=$1 WHERE id=$2',
    [b.curso, a.estudiante]), { code: '23503' });
  await assert.rejects(admin.query(`INSERT INTO teacher_assignments (institution_id,course_id,teacher_id,subject)
    VALUES ($1,$2,$3,'Arte')`, [a.id, a.curso, a.docente.id]), { code: '23505' });
  await assert.rejects(admin.query(`INSERT INTO teacher_assignments (institution_id,course_id,teacher_id,subject)
    VALUES ($1,$2,$3,'Arte')`, [a.id, a.curso, a.familia.id]), { code: '23503' });
  await assert.rejects(admin.query(`INSERT INTO classroom_guidelines (institution_id,student_id,guidance)
    VALUES ($1,$2,'Prueba')`, [a.id, b.estudiante]), { code: '23503' });
  await assert.rejects(admin.query('UPDATE registros_crisis_abc SET autor_id=$1 WHERE perfil_id=$2',
    [b.familia.id, a.estudiante]), { code: '23503' });
  await assert.rejects(admin.query('UPDATE consentimientos_lopdp SET destinatario_id=$1 WHERE perfil_id=$2',
    [b.docente.id, a.estudiante]), { code: '23503' });
});

void test('OH-10 G2 | RLS aísla lecturas y escrituras en ambas direcciones y limpia el pool', async () => {
  const privilegios = await app.query(`SELECT rolsuper, rolbypassrls, current_user = pg_get_userbyid(t.relowner) AS propietario
    FROM pg_roles, pg_class t WHERE rolname=current_user AND t.oid='clinical_records'::regclass`);
  assert.deepEqual(privilegios.rows, [{ rolsuper: false, rolbypassrls: false, propietario: false }]);
  await assert.rejects(conContexto(admin, { institucion: a.id, actor: a.dece }, async sql => sql.query('SELECT 1')),
    /rol de aplicación/);
  for (const [local, otra] of [[a,b], [b,a]] as const) {
    await sesion(local, local.dece, async sql => {
      for (const tabla of ['institutions','users','courses','students','clinical_records',
        'classroom_guidelines','registros_crisis_abc','consentimientos_lopdp']) {
        const clave = tabla === 'institutions' ? 'id' : 'institution_id';
        const filas = await sql.query(`SELECT DISTINCT ${clave} AS tenant FROM ${tabla}`);
        assert.deepEqual(filas.rows, [{ tenant: local.id }], tabla);
      }
      assert.equal((await sql.query('UPDATE clinical_records SET notes=$1 WHERE student_id=$2',
        ['Propia', local.estudiante])).rowCount, 1);
      assert.equal((await sql.query('UPDATE clinical_records SET notes=$1 WHERE student_id=$2',
        ['Ajena', otra.estudiante])).rowCount, 0);
      assert.equal((await sql.query('DELETE FROM classroom_guidelines WHERE institution_id=$1', [otra.id])).rowCount, 0);
    });
    assert.equal((await app.query('SELECT * FROM clinical_records')).rowCount, 0);
    await assert.rejects(sesion(local, local.dece, sql => sql.query(
      `INSERT INTO clinical_records (institution_id,student_id,notes) VALUES ($1,$2,'Ajena')`,
      [otra.id, otra.estudiante])), { code: '42501' });
    await assert.rejects(sesion(local, local.dece, sql => sql.query(
      'UPDATE clinical_records SET institution_id=$1,student_id=$2', [otra.id, otra.estudiante])), { code: '42501' });
    assert.equal((await app.query('SELECT * FROM institutions')).rowCount, 0);
    await sesion(local, local.familia, async sql => {
      assert.equal((await sql.query("UPDATE students SET alias='Otro' WHERE id=$1", [otra.estudiante])).rowCount, 0);
      assert.equal((await new PgPerfiles(sql).bloquear(otra.estudiante)), undefined);
    });
  }
});

void test('OH-76 RLS | solo DECE de la institución ve la proyección de docentes, sin abrir users', async () => {
  for (const [local, otra] of [[a, b], [b, a]] as const) {
    await sesion(local, local.dece, async sql => {
      const directorio = await sql.query<{ id: string }>('SELECT * FROM directory_teachers');
      assert.deepEqual(directorio.fields.map(f => f.name), ['id', 'display_name']);
      assert.deepEqual(directorio.rows.map(r => r.id).sort(), [local.docente.id, local.sinCurso.id].sort());
      assert.equal((await sql.query("SELECT correo,clave FROM users WHERE role='DOCENTE'")).rowCount, 0);
    });
    for (const actor of [local.docente, local.familia, local.externo, otra.dece,
      { ...local.docente, rol: 'DECE_INCLUSION' as const }]) {
      await sesion(local, actor, async sql => {
        assert.equal((await sql.query('SELECT * FROM directory_teachers')).rowCount, 0);
      });
    }
    assert.equal((await app.query('SELECT * FROM directory_teachers')).rowCount, 0);
  }
});

// Las tres consultas se ejecutan sin WHERE para que únicamente RLS filtre las filas.
async function visibles(actor: ActorInstitucional, esperados: string[]) {
  await sesion(a, actor, async sql => {
    for (const tabla of ['students', 'registros_crisis_abc', 'consentimientos_lopdp']) {
      const clave = tabla === 'students' ? 'id' : 'perfil_id';
      const filas = await sql.query<{ id: string }>(`SELECT DISTINCT ${clave} AS id FROM ${tabla}`);
      assert.deepEqual(filas.rows.map(f => f.id).sort(), [...esperados].sort(), tabla);
    }
  });
}

function insertarEpisodio(actor: ActorInstitucional, perfil: string, autor = actor.id) {
  return sesion(a, actor, sql => sql.query(`INSERT INTO registros_crisis_abc
    (perfil_id,autor_id,antecedente,conducta,consecuencia,tecnica)
    VALUES ($1,$2,'RUIDO','LLANTO','PAUSA','CIRCULO') RETURNING id`, [perfil, autor]));
}

async function sinEscritura(actor: ActorInstitucional, perfil: string) {
  await sesion(a, actor, async sql => {
    assert.equal((await sql.query("UPDATE students SET alias='Cambio' WHERE id=$1", [perfil])).rowCount, 0);
    assert.equal((await sql.query("UPDATE registros_crisis_abc SET efectividad='NO' WHERE perfil_id=$1",
      [perfil])).rowCount, 0);
  });
  await assert.rejects(insertarEpisodio(actor, perfil), { code: '42501' });
  await assert.rejects(sesion(a, actor, sql => sql.query(`INSERT INTO consentimientos_lopdp
    (perfil_id,autorizante_id,destinatario_id,finalidad,decision,version)
    VALUES ($1,$2,$2,'REGISTRO_ABC','ACEPTAR','1.0.0')`, [perfil, actor.id])), { code: '42501' });
}

void test('OH-10 RLS | las familias de una institución solo leen y escriben sus perfiles y registros', async () => {
  await visibles(a.familia, [a.estudiante]);
  await visibles(a.otraFamilia, [a.otroEstudiante]);
  await sinEscritura(a.familia, a.otroEstudiante);
  await sinEscritura(a.otraFamilia, a.estudiante);
  await assert.rejects(sesion(a, a.familia, sql => sql.query(`INSERT INTO students
    (familia_id,course_id,alias,edad) VALUES ($1,$2,'Prueba',10)`, [a.otraFamilia.id, a.otroCurso])),
  { code: '42501' });
  await assert.rejects(insertarEpisodio(a.familia, a.estudiante, a.otraFamilia.id), { code: '42501' });
});

void test('OH-10 RLS | docente sin curso queda excluido y el asignado solo accede a su curso', async () => {
  await visibles(a.sinCurso, []);
  await sinEscritura(a.sinCurso, a.estudiante);
  await sinEscritura(a.sinCurso, a.otroEstudiante);
  await assert.rejects(sesion(a, a.sinCurso, sql => sql.query(`INSERT INTO students
    (familia_id,course_id,alias,edad) VALUES ($1,$2,'Prueba',10)`, [a.familia.id, a.curso])),
  { code: '42501' });
  await visibles(a.docente, [a.estudiante]);
  await sinEscritura(a.docente, a.otroEstudiante);
  assert.equal((await insertarEpisodio(a.docente, a.estudiante)).rowCount, 1);
});

void test('OH-10 RLS | DECE ve los dos cursos de su institución y no puede cruzar instituciones', async () => {
  await visibles(a.dece, [a.estudiante, a.otroEstudiante]);
  await sinEscritura(a.dece, b.estudiante);
  await visibles({ ...a.docente, rol: 'DECE_INCLUSION' }, []);
  await visibles(b.dece, []);
});

void test('OH-10 RLS | solo FAMILIA puede registrarse por la conexión pública', async () => {
  const correo = randomUUID() + '@example.test';
  const alta = (rol: string) => conContexto(app, { institucion: a.id, correo }, sql =>
    sql.query("INSERT INTO users (correo,clave,role) VALUES ($1,'prueba',$2) RETURNING id", [correo, rol]));
  for (const rol of ['DOCENTE','PSICOLOGO','DECE_INCLUSION','REPRESENTANTE']) {
    await assert.rejects(alta(rol), { code: '42501' });
  }
  assert.equal((await alta('FAMILIA')).rowCount, 1);
});

void test('OH-10 RLS | REPRESENTANTE tiene el mismo alcance familiar para su propio estudiante', async () => {
  const representante = { id: randomUUID(), rol: 'REPRESENTANTE' as const };
  await admin.query(`INSERT INTO users (institution_id,id,role,correo,clave)
    VALUES ($1,$2,'REPRESENTANTE','representante@example.test','ficticia')`, [a.id, representante.id]);
  const perfil = await sesion(a, representante, async sql => {
    const repo = new PgPerfiles(sql);
    const propio = await repo.crear(representante.id, 'Luz', 11);
    await repo.guardarConsentimiento({ perfilId: propio.id, autorizanteId: representante.id,
      destinatarioId: representante.id, finalidad: 'REGISTRO_ABC', decision: 'ACEPTAR', version: '1.0.0' });
    return propio;
  });
  await insertarEpisodio(representante, perfil.id);
  await visibles(representante, [perfil.id]);
  await sinEscritura(representante, a.estudiante);
});

void test('OH-10 RLS | una sesión vencida ajena no se puede consultar, renovar ni eliminar', async () => {
  const propia = randomUUID();
  const vencida = randomUUID();
  await admin.query(`INSERT INTO sesiones (institution_id,usuario_id,huella,vence)
    VALUES ($1,$2,$3,now()+interval '1 hour'), ($1,$4,$5,now()-interval '1 hour')`,
  [a.id, a.familia.id, propia, a.otraFamilia.id, vencida]);
  const contexto = { institucion: a.id, actor: a.familia, huella: propia };
  await conContexto(app, contexto, async sql => {
    assert.deepEqual((await sql.query('SELECT huella FROM sesiones')).rows, [{ huella: propia }]);
    assert.equal((await sql.query('DELETE FROM sesiones WHERE vence <= now()')).rowCount, 0);
    assert.equal((await sql.query('DELETE FROM sesiones')).rowCount, 1);
  });
  await assert.rejects(conContexto(app, contexto, sql =>
    sql.query("UPDATE sesiones SET vence=now()+interval '1 day' WHERE huella=$1", [vencida])), { code: '42501' });
  assert.equal((await admin.query('SELECT 1 FROM sesiones WHERE huella=$1 AND vence<=now()', [vencida])).rowCount, 1);
});

void test('OH-10 RLS | psicología requiere delegación vigente posterior a la aceptación base', async () => {
  const decidir = (finalidad: 'REGISTRO_ABC' | 'INTERVENCION' | 'HISTORIAL', decision: 'ACEPTAR' | 'RETIRAR',
    version = aviso.version) => sesion(a, a.familia, sql => new PgPerfiles(sql).guardarConsentimiento({
    perfilId: a.estudiante, autorizanteId: a.familia.id, finalidad, decision, version,
    destinatarioId: finalidad === 'REGISTRO_ABC' ? a.familia.id : a.externo.id,
  }));
  await visibles(a.externo, []);
  await decidir('HISTORIAL', 'ACEPTAR', '0.9.0');
  await visibles(a.externo, []);
  await decidir('HISTORIAL', 'ACEPTAR', '1.0.0');
  await visibles(a.externo, []);
  await decidir('HISTORIAL', 'ACEPTAR');
  await visibles(a.externo, [a.estudiante]);
  await assert.rejects(insertarEpisodio(a.externo, a.estudiante), { code: '42501' });
  await decidir('HISTORIAL', 'RETIRAR');
  await visibles(a.externo, []);
  await decidir('INTERVENCION', 'ACEPTAR');
  assert.equal((await insertarEpisodio(a.externo, a.estudiante)).rowCount, 1);
  await decidir('REGISTRO_ABC', 'RETIRAR');
  await visibles(a.externo, []);
  await decidir('REGISTRO_ABC', 'ACEPTAR');
  await visibles(a.externo, []);
  await sinEscritura(a.externo, a.estudiante);
});

void test('OH-10 G3 | docente asignado solo lee pautas autorizadas de su curso y materia, sin expediente clínico', async () => {
  await sesion(a, a.docente, async sql => {
    const pautas = await sql.query('SELECT guidance FROM classroom_guidelines ORDER BY guidance');
    assert.deepEqual(pautas.rows, [{ guidance: 'Dar tiempo' }, { guidance: 'Mostrar una imagen' }]);
    assert.deepEqual((await sql.query('SELECT id FROM users')).rows, [{ id: a.docente.id }]);
    assert.equal((await sql.query('SELECT * FROM clinical_records')).rowCount, 0);
    assert.equal((await sql.query("UPDATE clinical_records SET notes='Cambio'")).rowCount, 0);
    assert.equal((await sql.query('DELETE FROM clinical_records')).rowCount, 0);
    assert.equal((await sql.query('UPDATE classroom_guidelines SET authorized=true')).rowCount, 0);
    assert.equal((await sql.query('SELECT * FROM teacher_assignments')).rowCount, 2);
  });
  await assert.rejects(sesion(a, a.docente, sql => sql.query(
    "INSERT INTO clinical_records (institution_id,student_id,notes) VALUES ($1,$2,'Prueba')",
    [a.id, a.estudiante])), { code: '42501' });
  for (const actor of [a.externo, a.familia, b.dece, { ...a.docente, rol: 'DECE_INCLUSION' as const }]) {
    await sesion(a, actor, async sql => {
      assert.equal((await sql.query('SELECT * FROM clinical_records')).rowCount, 0);
      assert.equal((await sql.query('SELECT * FROM classroom_guidelines')).rowCount, 0);
    });
  }
  await sesion(a, a.dece, async sql => {
    assert.equal((await sql.query('SELECT * FROM clinical_records')).rowCount, 1);
    assert.equal((await sql.query('SELECT * FROM classroom_guidelines')).rowCount, 5);
    await sql.query('UPDATE classroom_guidelines SET authorized=false');
  });
  await sesion(a, a.docente, async sql => {
    assert.equal((await sql.query('SELECT * FROM classroom_guidelines')).rowCount, 0);
  });
});

void test('OH-10 G4 | cierre ABC, consentimiento y valoración persisten sin columnas ni binarios de video', async () => {
  const catalogo = new CatalogoLocal();
  const seleccion = { antecedente: 'ESPERA', conducta: 'SE_ALEJA', consecuencia: 'ACOMPANAMIENTO' } as const;
  const tecnica = catalogo.catalogo()[1];
  const episodio = await sesion(a, a.familia, async sql => {
    const crisis = new PgCrisis(sql, catalogo);
    const inicio = await crisis.registrar(a.estudiante, a.familia.id, seleccion, tecnica);
    return crisis.cerrar(a.estudiante, inicio.id, 'PARCIAL');
  });
  assert.ok(episodio);
  await sesion(a, a.familia, async sql => {
    const crisis = new PgCrisis(sql, catalogo);
    const recuperado = await crisis.buscar(a.estudiante, episodio.id);
    assert.deepEqual(recuperado, {
      ...seleccion, id: episodio.id, autorId: a.familia.id, perfilId: a.estudiante,
      momento: episodio.momento, tecnica: 'HORIZONTE', video: 'horizonte.mp4',
      efectividad: 'PARCIAL', valoradaEn: episodio.valoradaEn, cerradoEn: episodio.valoradaEn,
    });
    assert.ok(recuperado.valoradaEn instanceof Date);
    assert.ok((await crisis.conteos(a.estudiante)).some(r =>
      r.tecnica === 'HORIZONTE' && r.efectividad === 'PARCIAL' && r.cantidad === 1));
    assert.equal((await new PgPerfiles(sql).decisiones(a.estudiante))[0]?.decision, 'ACEPTAR');
  });
  const multimedia = await admin.query(`SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema=current_schema() AND (column_name ILIKE '%video%' OR udt_name IN ('bytea','_bytea','oid'))`);
  assert.deepEqual(multimedia.rows, []);
  const rutinas = await admin.query(`SELECT proname FROM pg_proc
    WHERE pronamespace=current_schema()::regnamespace AND (provolatile <> 's' OR prokind <> 'f'
      OR prolang <> (SELECT oid FROM pg_language WHERE lanname='sql')
      OR (prosecdef AND proname NOT IN ('app_psychologist_consent', 'app_permiso_aula', 'app_valid_family_ids')))`);
  assert.deepEqual(rutinas.rows, []);
  const triggers = await admin.query(`SELECT tgname FROM pg_trigger t JOIN pg_class c ON t.tgrelid=c.oid
    WHERE c.relnamespace=current_schema()::regnamespace AND NOT t.tgisinternal`);
  assert.deepEqual(triggers.rows, []);
});

void test('OH-35 RLS | las decisiones de análisis quedan entre titular y destinatario de la institución', async () => {
  for (const finalidad of ['ANALISIS_LOCAL', 'ANALISIS_EXTERNO_IA'] as const) {
    const datos = {
      perfilId: b.estudiante, autorizanteId: b.familia.id, destinatarioId: b.dece.id,
      finalidad, decision: 'RECHAZAR', version: '1.0.0',
    } as const;
    await sesion(b, b.familia, sql => new PgPerfiles(sql).guardarConsentimiento(datos));
    for (const actor of [b.familia, b.dece, b.docente, b.otraFamilia, a.dece]) {
      const resultado = await sesion(b, actor, sql => sql.query(
        'SELECT 1 FROM consentimientos_lopdp WHERE finalidad=$1', [finalidad]));
      assert.equal(resultado.rowCount, actor === b.familia || actor === b.dece ? 1 : 0, finalidad);
    }
    await assert.rejects(sesion(b, b.docente, sql => new PgPerfiles(sql).guardarConsentimiento({
      ...datos, autorizanteId: b.docente.id,
    })), { code: '42501' });
  }
  await sesion(a, a.dece, async sql => {
    assert.deepEqual(await new PgCrisis(sql, new CatalogoLocal()).antecedentesRecientes(b.estudiante), []);
  });
});

void test('OH-13 RLS | solo el autor con permiso vigente puede cerrar y el retiro impide leer los conteos', async () => {
  const { estudiante, docente, familia, dece } = b;
  const catalogo = new CatalogoLocal();
  const cerrar = (actor: ActorInstitucional, id: string) => sesion(b, actor, sql => sql.query(
    `UPDATE registros_crisis_abc SET efectividad='SI', valorada_en=now(), cerrado_en=now() WHERE id=$1`, [id]));
  const conteos = (actor: ActorInstitucional) =>
    sesion(b, actor, sql => new PgCrisis(sql, catalogo).conteos(estudiante));
  const decidir = (destino: ActorInstitucional, decision: 'ACEPTAR' | 'RETIRAR') =>
    sesion(b, familia, sql => new PgPerfiles(sql).guardarConsentimiento({
      perfilId: estudiante, autorizanteId: familia.id, destinatarioId: destino.id, decision,
      finalidad: destino.id === familia.id ? 'REGISTRO_ABC' : 'INTERVENCION', version: aviso.version,
    }));
  const propio = await sesion(b, docente, sql => new PgCrisis(sql, catalogo).registrar(estudiante, docente.id,
    { antecedente: 'RUIDO', conducta: 'LLANTO', consecuencia: 'PAUSA' }, catalogo.catalogo()[0]));
  assert.equal((await cerrar(familia, propio.id)).rowCount, 0);
  assert.equal((await cerrar(dece, propio.id)).rowCount, 0);
  assert.equal((await cerrar(a.docente, propio.id)).rowCount, 0);
  await sesion(a, a.docente, async sql => {
    const crisis = new PgCrisis(sql, catalogo);
    assert.deepEqual(await crisis.conteos(estudiante), []);
    assert.equal(await crisis.cerrar(estudiante, propio.id, 'NO'), undefined);
  });
  assert.deepEqual(await conteos(docente), [{ tecnica: 'CIRCULO', efectividad: 'SI', cantidad: 1 }]);
  await decidir(docente, 'RETIRAR');
  assert.deepEqual(await conteos(docente), []);
  assert.equal((await cerrar(docente, propio.id)).rowCount, 0);
  await decidir(docente, 'ACEPTAR');
  assert.equal((await cerrar(docente, propio.id)).rowCount, 1);
  assert.equal((await cerrar(docente, propio.id)).rowCount, 0);
  await decidir(familia, 'RETIRAR');
  assert.deepEqual(await conteos(familia), []);
  await decidir(familia, 'ACEPTAR');
  assert.deepEqual(await conteos(docente), []);
  assert.deepEqual(await conteos(familia), [{ tecnica: 'CIRCULO', efectividad: 'SI', cantidad: 2 }]);
});

void test('OH-42 RLS | observaciones solo con asignación, institución y permisos vigentes', async () => {
  const i = institucion();
  await sembrar(i);
  const crear = (actor: ActorInstitucional, id = i.estudiante) =>
    sesion(i, actor, sql => new PgPerfiles(sql).crearObservacion(id, 'Apoyo visual de prueba'));
  const listar = (actor: ActorInstitucional) =>
    sesion(i, actor, sql => new PgPerfiles(sql).observaciones(i.estudiante, 10, 0));
  const docente = await crear(i.docente);
  assert.equal(docente.autorId, i.docente.id);
  assert.equal(docente.ninoId, i.estudiante);
  assert.deepEqual(await listar(i.dece), [docente]);
  const inclusion = await crear(i.dece);
  assert.equal(inclusion.autorId, i.dece.id);
  assert.equal((await listar(i.docente)).length, 2);
  assert.deepEqual(await sesion(i, i.docente, sql => new PgPerfiles(sql).expedientes(i.estudiante)), []);
  for (const actor of [i.sinCurso, i.familia, i.externo, a.dece, { ...i.docente, rol: 'DECE_INCLUSION' as const }]) {
    assert.deepEqual(await listar(actor), []);
    await assert.rejects(crear(actor), { code: '42501' });
  }
  await assert.rejects(crear(i.docente, i.otroEstudiante), { code: '42501' });
  await assert.rejects(crear(i.dece, a.estudiante), { code: '42501' });
  await assert.rejects(sesion(i, i.docente, sql => sql.query(
    "INSERT INTO observaciones_aula (nino_id,autor_id,texto) VALUES ($1,$2,'Prueba')",
    [i.estudiante, i.dece.id])), { code: '42501' });
  await assert.rejects(admin.query(
    "INSERT INTO observaciones_aula (institution_id,nino_id,autor_id,texto) VALUES ($1,$2,$3,'Prueba')",
    [i.id, a.estudiante, i.dece.id]), { code: '23503' });
  for (const actor of [i.docente, i.dece]) {
    await sesion(i, i.familia, sql => new PgPerfiles(sql).guardarConsentimiento({
      perfilId: i.estudiante, autorizanteId: i.familia.id, destinatarioId: actor.id,
      finalidad: actor.rol === 'DOCENTE' ? 'INTERVENCION' : 'HISTORIAL', decision: 'RETIRAR', version: aviso.version,
    }));
    assert.deepEqual(await listar(actor), []);
    await assert.rejects(crear(actor), { code: '42501' });
  }
});

void test('OH-19 RLS | DIAC vinculado al expediente, versiones concurrentes y retiro del permiso', async () => {
  const i = institucion();
  await sembrar(i);
  const [expediente] = await sesion(i, i.dece, sql => new PgPerfiles(sql).expedientes(i.estudiante));
  assert.ok(expediente);
  assert.deepEqual(Object.keys(expediente), ['expedienteId']);
  const { expedienteId } = expediente;
  const campos = { objetivo: 'Participar', estrategia: 'Modelar', evaluacion: 'Observar', apoyo: 'Pictograma' };
  const validar = (actor: ActorInstitucional, ficha = expedienteId, pool = app) =>
    conContexto(pool, { institucion: i.id, actor }, async sql => {
      const repo = new PgPerfiles(sql);
      await repo.bloquear(i.estudiante);
      return repo.validarDiac(i.estudiante, ficha, 2, campos);
    });
  const permitir = (decision: 'ACEPTAR' | 'RETIRAR') => sesion(i, i.familia, sql =>
    new PgPerfiles(sql).guardarConsentimiento({
      perfilId: i.estudiante, autorizanteId: i.familia.id, destinatarioId: i.dece.id,
      finalidad: 'ANALISIS_LOCAL', decision, version: '1.0.0',
    }));
  await assert.rejects(validar(i.dece), { code: '42501' });
  await permitir('ACEPTAR');
  const pool = new Pool({ connectionString: db.appUrl, max: 2 });
  try {
    const resultados = await Promise.all([validar(i.dece, expedienteId, pool), validar(i.dece, expedienteId, pool)]);
    assert.deepEqual(resultados.map(r => r.version).sort(), [1, 2]);
    for (const r of resultados) {
      assert.equal(r.estado, 'VALIDADO_DECE');
      assert.equal(r.expedienteId, expedienteId);
      assert.ok(r.validadoEn instanceof Date);
      assert.deepEqual(r.campos, campos);
    }
  } finally {
    await pool.end();
  }
  const crearFicha = async (id: string) => (await admin.query<{ id: string }>(
    "INSERT INTO clinical_records (institution_id,student_id,notes) VALUES ($1,$2,'Reservado') RETURNING id",
    [i.id, id])).rows[0]!.id;
  assert.equal((await validar(i.dece, await crearFicha(i.estudiante))).version, 1);
  await assert.rejects(validar(i.dece, await crearFicha(i.otroEstudiante)), { code: '23503' });
  const leer = (actor: ActorInstitucional) => sesion(i, actor, sql => sql.query('SELECT 1 FROM diac_validaciones'));
  for (const actor of [i.docente, i.familia, i.externo, a.dece]) {
    assert.equal((await leer(actor)).rowCount, 0);
    await assert.rejects(validar(actor), { code: '42501' });
  }
  // DECE no puede borrar validaciones DIAC firmadas (RLS restrictiva ARCO: 0 filas afectadas).
  assert.equal((await sesion(i, i.dece, sql => sql.query('DELETE FROM diac_validaciones'))).rowCount, 0);
  await permitir('RETIRAR');
  assert.equal((await leer(i.dece)).rowCount, 0);
  await assert.rejects(validar(i.dece), { code: '42501' });
  assert.equal((await admin.query('SELECT 1 FROM diac_validaciones WHERE nino_id=$1', [i.estudiante])).rowCount, 3);
});

void test('Actualización desde OH-2 | conserva UUID, titular, decisión y episodio previo', async () => {
  const esquema = 'previo_' + randomUUID().replaceAll('-', '');
  const anterior = new URL(db.url);
  anterior.searchParams.set('options', '-c search_path=' + esquema);
  const runtime = new URL(db.appUrl);
  runtime.searchParams.set('options', '-c search_path=' + esquema);
  await admin.query('CREATE SCHEMA ' + esquema);
  const v1 = new Pool({ connectionString: anterior.href });
  const v2 = new Pool({ connectionString: runtime.href });
  try {
    await v1.query(await readFile(join(__dirname, '../../migrations/001_core.sql'), 'utf8'));
    await v1.query('ALTER TABLE registros_crisis_abc ADD COLUMN video_object_key text NOT NULL');
    await v1.query("CREATE TABLE migraciones (archivo text PRIMARY KEY); INSERT INTO migraciones VALUES ('001_core.sql')");
    await v1.query("INSERT INTO usuarios VALUES ($1,'familia@example.test','ficticia','FAMILIA')", [a.familia.id]);
    await v1.query("INSERT INTO perfiles_ninos VALUES ($1,$2,'Sol',5)", [a.estudiante,a.familia.id]);
    await v1.query(`INSERT INTO consentimientos_lopdp (perfil_id,autorizante_id,destinatario_id,finalidad,decision,version)
      VALUES ($1,$2,$2,'REGISTRO_ABC','ACEPTAR','1.0.0')`, [a.estudiante,a.familia.id]);
    await v1.query(`INSERT INTO registros_crisis_abc
      (perfil_id,autor_id,antecedente,conducta,consecuencia,tecnica,video_object_key,efectividad)
      VALUES ($1,$2,'RUIDO','LLANTO','PAUSA','CIRCULO','circulo.mp4','NO')`, [a.estudiante,a.familia.id]);
    await migrar(anterior.href, db.rol);
    await conContexto(v2, { institucion: '00000000-0000-4000-8000-000000000001', actor: a.familia }, async sql => {
      const perfiles = new PgPerfiles(sql);
      assert.equal((await perfiles.bloquear(a.estudiante))?.familiaId, a.familia.id);
      assert.equal((await perfiles.decisiones(a.estudiante))[0]?.version, '1.0.0');
      const [previo] = await new PgCrisis(sql, new CatalogoLocal()).historial(a.estudiante, 10, 0);
      assert.equal(previo?.efectividad, 'NO');
      assert.equal(previo.video, 'circulo.mp4');
    });
  } finally {
    await v2.end();
    await v1.end();
    await admin.query('DROP SCHEMA ' + esquema + ' CASCADE');
  }
});

void test('OH-10 | una instalación con la política anterior se actualiza sin perder perfiles', async () => {
  await admin.query(`ALTER TABLE migraciones DROP COLUMN revision;
    DROP POLICY student_tenant ON students;
    CREATE POLICY student_tenant ON students USING (institution_id = app_institution_id())`);
  try {
    await sesion(a, a.familia, async sql => {
      assert.equal((await sql.query('SELECT 1 FROM students WHERE id=$1', [a.otroEstudiante])).rowCount, 1);
    });
  } finally {
    await migrar(db.url, db.rol);
  }
  await visibles(a.familia, [a.estudiante]);
  await visibles(a.otraFamilia, [a.otroEstudiante]);
});

void test('API v1 | dos instituciones en la misma base aíslan cuentas, sesiones y perfiles HTTP', async () => {
  const apps: Awaited<ReturnType<typeof iniciar>>[] = [];
  const entorno = { DATABASE_URL: process.env.DATABASE_URL, OHANA_INSTITUTION_ID: process.env.OHANA_INSTITUTION_ID };
  const credenciales = { correo: 'prueba@example.test', clave: randomUUID() };
  try {
    process.env.DATABASE_URL = db.appUrl;
    const clientes: { url: string; token: string; id: string }[] = [];
    for (const institucion of [a, b]) {
      process.env.OHANA_INSTITUTION_ID = institucion.id;
      const nest = await iniciar(0);
      apps.push(nest);
      const url = await nest.getUrl() + '/api/v1';
      const post = (ruta: string, datos: unknown, token?: string) => fetch(url + ruta, {
        method: 'POST', headers: {
          'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}),
        }, body: JSON.stringify(datos),
      });
      for (const rol of ['DOCENTE', 'PSICOLOGO', 'DECE_INCLUSION', 'REPRESENTANTE']) {
        const indebida = await post('/auth/registro', { ...credenciales, rol });
        assert.equal(indebida.status, 400);
      }
      const alta = await post('/auth/registro', { ...credenciales, rol: 'FAMILIA' });
      assert.equal(alta.status, 201);
      const login = await post('/auth/login', credenciales);
      assert.equal(login.status, 200);
      const { token } = z.object({ token: z.string() }).parse(await login.json());
      const nuevo = await post('/ninos', { alias: 'Luz', edad: 6,
        consentimiento: { version: aviso.version, decision: 'ACEPTAR' } }, token);
      assert.equal(nuevo.status, 201);
      const { perfil } = z.object({ perfil: z.object({ id: z.uuid() }) }).parse(await nuevo.json());
      const fila = await admin.query('SELECT institution_id,course_id FROM students WHERE id=$1', [perfil.id]);
      assert.deepEqual(fila.rows, [{ institution_id: institucion.id, course_id: institucion.curso }]);
      clientes.push({ url, token, id: perfil.id });
    }
    for (const local of clientes) {
      const otra = clientes.find(c => c !== local)!;
      const consultar = (id: string, token: string) => fetch(local.url + '/ninos/' + id + '/historial',
        { headers: { Authorization: 'Bearer ' + token } });
      assert.equal((await consultar(local.id, local.token)).status, 200);
      assert.equal((await consultar(otra.id, local.token)).status, 403);
      assert.equal((await consultar(otra.id, otra.token)).status, 401);
    }
  } finally {
    await Promise.all(apps.map(nest => nest.close()));
    for (const [key, valor] of Object.entries(entorno)) {
      if (valor === undefined) delete process.env[key];
      else process.env[key] = valor;
    }
  }
});

void test('OH-43 RLS | private_documents aísla instituciones y restringe lectura/escritura solo a DECE_INCLUSION', async () => {
  // Usar familias independientes de las renovaciones de REGISTRO_ABC de OH-10 y OH-13.
  const a = institucion();
  const b = institucion();
  await sembrar(a);
  await sembrar(b);
  const hash = 'b'.repeat(64);
  const claveInstA = `inst/${a.id}/${randomUUID().toLowerCase()}`;
  const claveEstA = `inst/${a.id}/${randomUUID().toLowerCase()}`;
  const claveB = `inst/${b.id}/${randomUUID().toLowerCase()}`;
  await sesion(a, a.dece, async sql => {
    await sql.query(
      `INSERT INTO private_documents (student_id, object_key, content_type, size_bytes, sha256, uploaded_by)
       VALUES (NULL, $1, 'application/pdf', 120, $2, $3)`,
      [claveInstA, hash, a.dece.id],
    );
    await sql.query(
      `INSERT INTO private_documents (student_id, object_key, content_type, size_bytes, sha256, uploaded_by)
       VALUES ($1, $2, 'application/pdf', 120, $3, $4)`,
      [a.estudiante, claveEstA, hash, a.dece.id],
    );
  });
  await sesion(b, b.dece, sql => sql.query(
    `INSERT INTO private_documents (student_id, object_key, content_type, size_bytes, sha256, uploaded_by)
     VALUES ($1, $2, 'application/pdf', 120, $3, $4)`,
    [b.estudiante, claveB, hash, b.dece.id],
  ));

  // Rechazar clave de otra institución y MIME prohibido (audio) a nivel de esquema.
  await assert.rejects(sesion(a, a.dece, sql => sql.query(
    `INSERT INTO private_documents (object_key, content_type, size_bytes, sha256, uploaded_by)
     VALUES ($1, 'application/pdf', 120, $2, $3)`,
    [`inst/${b.id}/${randomUUID().toLowerCase()}`, hash, a.dece.id],
  )), { code: '23514' });
  await assert.rejects(sesion(a, a.dece, sql => sql.query(
    `INSERT INTO private_documents (object_key, content_type, size_bytes, sha256, uploaded_by)
     VALUES ($1, 'audio/mpeg', 120, $2, $3)`,
    [`inst/${a.id}/${randomUUID().toLowerCase()}`, hash, a.dece.id],
  )), { code: '23514' });

  // DECE de A ve sus 2 documentos; DECE de B solo el suyo.
  await sesion(a, a.dece, async sql => {
    const { rows } = await sql.query<{ object_key: string }>('SELECT object_key FROM private_documents ORDER BY object_key');
    assert.deepEqual(rows.map(r => r.object_key), [claveEstA, claveInstA].sort());
  });
  await sesion(b, b.dece, async sql => {
    const { rows } = await sql.query<{ object_key: string }>('SELECT object_key FROM private_documents');
    assert.deepEqual(rows, [{ object_key: claveB }]);
  });

  // Incluso con INTERVENCION e HISTORIAL (aviso 1.1.0), PSICOLOGO no lee ni inserta documentos privados.
  await sesion(a, a.familia, async sql => {
    await sql.query(
      `INSERT INTO consentimientos_lopdp (perfil_id, autorizante_id, destinatario_id, finalidad, decision, version)
       VALUES ($1, $2, $3, 'INTERVENCION', 'ACEPTAR', $4),
              ($1, $2, $3, 'HISTORIAL', 'ACEPTAR', $4)`,
      [a.estudiante, a.familia.id, a.externo.id, aviso.version],
    );
  });
  for (const denegado of [a.externo, a.docente, a.familia, b.dece, b.externo]) {
    await sesion(a, denegado, async sql => {
      assert.equal((await sql.query('SELECT id FROM private_documents')).rowCount, 0);
    });
  }
  await assert.rejects(sesion(a, a.externo, sql => sql.query(
    `INSERT INTO private_documents (student_id, object_key, content_type, size_bytes, sha256, uploaded_by)
     VALUES ($1, $2, 'application/pdf', 100, $3, $4)`,
    [a.estudiante, `inst/${a.id}/${randomUUID().toLowerCase()}`, hash, a.externo.id],
  )), { code: '42501' });
  await assert.rejects(sesion(a, a.docente, sql => sql.query(
    `INSERT INTO private_documents (object_key, content_type, size_bytes, sha256, uploaded_by)
     VALUES ($1, 'application/pdf', 100, $2, $3)`,
    [`inst/${a.id}/${randomUUID().toLowerCase()}`, hash, a.docente.id],
  )), { code: '42501' });
  assert.equal((await app.query('SELECT id FROM private_documents')).rowCount, 0);
});

void test('OH-77 CA-03 | RLS filtra SELECT y bloquea INSERT directo tras el retiro, incluso al renovar la base', async () => {
  const i = institucion();
  await sembrar(i);
  const insertar = (studentId: string | null) => sesion(i, i.dece, sql => sql.query(
    `INSERT INTO private_documents (student_id, object_key, content_type, size_bytes, sha256, uploaded_by)
     VALUES ($1, $2, 'text/csv', 15, $3, $4)`,
    [studentId, `inst/${i.id}/${randomUUID()}`, 'f'.repeat(64), i.dece.id],
  ));
  const listar = () => sesion(i, i.dece, async sql =>
    (await sql.query<{ student_id: string | null }>('SELECT student_id FROM private_documents')).rows);
  const decidir = (finalidad: 'HISTORIAL' | 'REGISTRO_ABC', decision: 'ACEPTAR' | 'RETIRAR') =>
    sesion(i, i.familia, sql => new PgPerfiles(sql).guardarConsentimiento({
      perfilId: i.estudiante, autorizanteId: i.familia.id, version: aviso.version, finalidad, decision,
      destinatarioId: finalidad === 'HISTORIAL' ? i.dece.id : i.familia.id,
    }));
  await insertar(null);
  await insertar(i.estudiante);
  assert.equal((await listar()).length, 2);
  await decidir('HISTORIAL', 'RETIRAR');
  assert.deepEqual(await listar(), [{ student_id: null }]);
  await assert.rejects(insertar(i.estudiante), { code: '42501' });
  await decidir('HISTORIAL', 'ACEPTAR');
  assert.equal((await listar()).length, 2);
  await decidir('REGISTRO_ABC', 'RETIRAR');
  await decidir('REGISTRO_ABC', 'ACEPTAR');
  assert.deepEqual(await listar(), [{ student_id: null }]);
  await assert.rejects(insertar(i.estudiante), { code: '42501' });
});

void test('OH-77 RLS | solo DECE de la misma institución recupera reservas sin poder elegir la clave', async () => {
  const clave = await sesion(a, a.dece, sql => new PgDocumentos(sql).reservarCarga());
  assert.ok(clave.startsWith(`inst/${a.id}/`));
  await assert.rejects(sesion(a, a.dece, sql => sql.query(
    'INSERT INTO pending_document_uploads (object_key) VALUES ($1)', [`inst/${a.id}/${randomUUID()}`],
  )), { code: '42501' });
  assert.equal(await sesion(a, a.dece, sql => new PgDocumentos(sql).tomarCargaVencida()), undefined);
  await admin.query("UPDATE pending_document_uploads SET created_at=now()-interval '16 minutes' WHERE object_key=$1", [clave]);
  for (const [institucion, actor] of [[b, b.dece], [a, a.docente], [a, a.familia]] as const) {
    await sesion(institucion, actor, async sql => {
      const repo = new PgDocumentos(sql);
      assert.equal(await repo.tomarCargaVencida(), undefined);
      assert.equal(await repo.tomarCarga(clave), false);
    });
  }
  assert.equal(await sesion(a, a.dece, sql => new PgDocumentos(sql).tomarCargaVencida()), clave);
});

void test('OH-43 RLS | estudiantes importados con familia_id NULL fallan cerrado y tablas de importación se aíslan', async () => {
  const claveExterna = 'EST-NULL-' + randomUUID().slice(0, 8);
  const hash = 'c'.repeat(64);
  let studentId = '';
  await sesion(a, a.dece, async sql => {
    const lote = (await sql.query<{ id: string }>(
      `INSERT INTO student_imports (idempotency_key, content_sha256, created_by, accepted_count)
       VALUES ($1, $2, $3, 1) RETURNING id`,
      ['lote-' + randomUUID(), hash, a.dece.id],
    )).rows[0]!;
    const est = (await sql.query<{ id: string }>(
      `INSERT INTO students (familia_id, course_id, alias, edad)
       VALUES (NULL, $1, 'Nube', 7) RETURNING id`,
      [a.curso],
    )).rows[0]!;
    studentId = est.id;
    await sql.query(
      `INSERT INTO imported_students_map (external_key, student_id, import_id)
       VALUES ($1, $2, $3)`,
      [claveExterna, est.id, lote.id],
    );
  });

  // DECE de A ve el estudiante; DOCENTE asignado al curso también; FAMILIA y PSICOLOGO no.
  await sesion(a, a.dece, async sql => {
    assert.equal((await sql.query('SELECT id FROM students WHERE id=$1', [studentId])).rowCount, 1);
    assert.equal(await new PgDocumentos(sql).historialVigente(studentId), false);
    assert.equal((await sql.query('SELECT 1 FROM imported_students_map WHERE external_key=$1', [claveExterna])).rowCount, 1);
  });
  await sesion(a, a.docente, async sql => {
    assert.equal((await sql.query('SELECT id FROM students WHERE id=$1', [studentId])).rowCount, 1);
    assert.equal((await sql.query('SELECT 1 FROM student_imports')).rowCount, 0);
    assert.equal((await sql.query('SELECT 1 FROM imported_students_map')).rowCount, 0);
  });
  for (const bloqueado of [a.familia, a.externo, a.sinCurso, b.dece]) {
    await sesion(a, bloqueado, async sql => {
      assert.equal((await sql.query('SELECT id FROM students WHERE id=$1', [studentId])).rowCount, 0);
      assert.equal((await sql.query('SELECT 1 FROM student_imports')).rowCount, 0);
      assert.equal((await sql.query('SELECT 1 FROM imported_students_map')).rowCount, 0);
    });
  }
  await assert.rejects(sesion(a, a.familia, sql => sql.query(
    `INSERT INTO consentimientos_lopdp (perfil_id, autorizante_id, destinatario_id, finalidad, decision, version)
     VALUES ($1, $2, $2, 'REGISTRO_ABC', 'ACEPTAR', $3)`,
    [studentId, a.familia.id, aviso.version],
  )), { code: '42501' });

  // app_valid_family_ids resuelve en una sola consulta solo familias/representantes propios para DECE_INCLUSION.
  const candidatos = [a.familia.id, a.otraFamilia.id, a.docente.id, b.familia.id, randomUUID()];
  await sesion(a, a.dece, async sql => {
    const { rows } = await sql.query<{ id: string }>('SELECT app_valid_family_ids($1::uuid[]) AS id', [candidatos]);
    assert.deepEqual(rows.map(r => r.id).sort(), [a.familia.id, a.otraFamilia.id].sort());
  });
  for (const noDece of [a.docente, a.familia, a.externo, { ...a.docente, rol: 'DECE_INCLUSION' as const }]) {
    await sesion(a, noDece, async sql => {
      const { rows } = await sql.query<{ id: string }>('SELECT app_valid_family_ids($1::uuid[]) AS id', [candidatos]);
      assert.equal(rows.length, 0);
    });
  }
});

void test('OH-45 RLS | audit_logs es append-only por institución y DELETE ARCO protege el perfil de control', async () => {
  const refA = randomUUID();
  const refB = randomUUID();
  await sesion(a, a.dece, sql => sql.query(
    `INSERT INTO audit_logs (accion, resultado, referencia_auditoria, actor_id, rol)
     VALUES ('ACCESO_HISTORIAL', 'PERMITIDO', $1, $2, $3)`,
    [refA, a.dece.id, a.dece.rol],
  ));
  await sesion(b, b.dece, sql => sql.query(
    `INSERT INTO audit_logs (accion, resultado, referencia_auditoria, actor_id, rol)
     VALUES ('ACCESO_HISTORIAL', 'RECHAZADO_403', $1, $2, $3)`,
    [refB, b.dece.id, b.dece.rol],
  ));
  // Solo DECE de la propia institución lee audit_logs.
  await sesion(a, a.dece, async sql => {
    const { rows } = await sql.query<{ referencia_auditoria: string }>('SELECT referencia_auditoria FROM audit_logs');
    assert.ok(rows.some(r => r.referencia_auditoria === refA));
    assert.ok(!rows.some(r => r.referencia_auditoria === refB));
  });
  for (const noDece of [a.familia, a.docente, a.externo]) {
    await sesion(a, noDece, async sql => {
      assert.equal((await sql.query('SELECT 1 FROM audit_logs')).rowCount, 0);
    });
  }
  // append-only: el rol de la API no tiene UPDATE ni DELETE sobre audit_logs.
  await assert.rejects(sesion(a, a.dece, sql => sql.query("UPDATE audit_logs SET resultado='ERROR'")), { code: '42501' });
  await assert.rejects(sesion(a, a.dece, sql => sql.query('DELETE FROM audit_logs')), { code: '42501' });

  // Sin app.arco_student_id, ni siquiera el titular puede borrar su perfil ni el de control.
  await sesion(a, a.familia, async sql => {
    assert.equal((await sql.query('DELETE FROM students WHERE id=$1', [a.estudiante])).rowCount, 0);
    assert.equal((await sql.query('DELETE FROM students WHERE id=$1', [a.otroEstudiante])).rowCount, 0);
  });
  // Con app.arco_student_id fijado en otro estudiante, tampoco puede borrar el ajeno.
  await sesion(a, a.familia, async sql => {
    await sql.query("SELECT set_config('app.arco_student_id', $1, true)", [a.otroEstudiante]);
    assert.equal((await sql.query('DELETE FROM students WHERE id=$1', [a.otroEstudiante])).rowCount, 0);
    assert.equal((await sql.query('DELETE FROM students WHERE id=$1', [a.estudiante])).rowCount, 0);
  });
  assert.equal((await admin.query('SELECT 1 FROM students WHERE id=$1', [a.estudiante])).rowCount, 1);
  assert.equal((await admin.query('SELECT 1 FROM students WHERE id=$1', [a.otroEstudiante])).rowCount, 1);

  // Vista arco_pending_cleanups: solo FAMILIA/REPRESENTANTE encola object_key de su institución;
  // DECE recupera la entrada vencida vía pending_document_uploads sin ampliar permisos INSERT directos.
  const keyPendiente = `inst/${a.id}/${randomUUID().toLowerCase()}`;
  const keyOtraInst = `inst/${b.id}/${randomUUID().toLowerCase()}`;
  await sesion(a, a.familia, sql => new PgArco(sql).encolarLimpiezaMinio(keyPendiente));
  await sesion(a, a.familia, sql => new PgArco(sql).encolarLimpiezaMinio(keyPendiente)); // idempotente
  await assert.rejects(
    sesion(a, a.familia, sql => new PgArco(sql).encolarLimpiezaMinio(keyOtraInst)),
    { code: /^(44000|42501)$/ },
  );
  assert.equal(
    (await admin.query('SELECT 1 FROM pending_document_uploads WHERE object_key=$1', [keyOtraInst])).rowCount,
    0,
  );
  for (const [institucion, actor] of [[a, a.dece], [a, a.docente], [a, a.externo], [b, a.familia]] as const) {
    await assert.rejects(
      sesion(institucion, actor, sql => new PgArco(sql).encolarLimpiezaMinio(`inst/${institucion.id}/${randomUUID().toLowerCase()}`)),
      { code: /^(44000|42501)$/ },
    );
  }
  const encolada = await admin.query<{ object_key: string }>(
    'SELECT object_key FROM pending_document_uploads WHERE object_key=$1', [keyPendiente],
  );
  assert.equal(encolada.rowCount, 1);
  await admin.query(
    "UPDATE pending_document_uploads SET created_at=now()-interval '16 minutes' WHERE object_key=$1",
    [keyPendiente],
  );
  assert.equal(await sesion(b, b.dece, sql => new PgDocumentos(sql).tomarCargaVencida()), undefined);
  assert.equal(await sesion(a, a.dece, sql => new PgDocumentos(sql).tomarCargaVencida()), keyPendiente);
});
