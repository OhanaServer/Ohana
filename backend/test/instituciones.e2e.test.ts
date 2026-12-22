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
import { PgCrisis } from '../src/repositories/crisis.repository';
import { conContexto, type ActorInstitucional } from '../src/repositories/database';
import { PgPerfiles } from '../src/repositories/perfiles.repository';
import { postgres } from './postgres';

const tablas = ['institutions', 'courses', 'students', 'users', 'teacher_assignments',
  'clinical_records', 'classroom_guidelines'];
const protegidas = [...tablas, 'registros_crisis_abc', 'sesiones', 'consentimientos_lopdp'];

function institucion() {
  return {
    id: randomUUID(), curso: randomUUID(), otroCurso: randomUUID(), estudiante: randomUUID(),
    otroEstudiante: randomUUID(), docente: { id: randomUUID(), rol: 'DOCENTE' as const },
    dece: { id: randomUUID(), rol: 'DECE_INCLUSION' as const },
    familia: { id: randomUUID(), rol: 'FAMILIA' as const },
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
  for (const actor of [i.familia, i.docente, i.dece, i.externo]) {
    await admin.query(`INSERT INTO users (institution_id,id,role,correo,clave)
      VALUES ($1,$2,$3,$4,'ficticia')`, [i.id, actor.id, actor.rol, actor.rol + '@example.test']);
  }
  await admin.query(`INSERT INTO students (institution_id,id,course_id,alias,edad,familia_id)
    VALUES ($1,$2,$3,'Sol',5,$4), ($1,$5,$6,'Luna',14,$4)`,
  [i.id, i.estudiante, i.curso, i.familia.id, i.otroEstudiante, i.otroCurso]);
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
    VALUES ($1,$2,$3,$3,'REGISTRO_ABC','ACEPTAR','1.0.0')`, [i.id, i.estudiante, i.familia.id]);
  await admin.query(`INSERT INTO registros_crisis_abc
    (institution_id,perfil_id,autor_id,antecedente,conducta,consecuencia,tecnica,efectividad)
    VALUES ($1,$2,$3,'RUIDO','LLANTO','PAUSA','CIRCULO','SI')`, [i.id, i.estudiante, i.familia.id]);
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

void test('OH-10 G1 | migraciones repetibles, siete tablas, claves compuestas y asignaciones N:M únicas', async () => {
  const registro = await admin.query<{ archivo: string }>('SELECT archivo FROM migraciones ORDER BY archivo');
  assert.deepEqual(registro.rows.map(r => r.archivo), ['001_core.sql','002_institutions.sql','003_rls.sql']);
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
    return crisis.valorar(a.estudiante, inicio.id, 'PARCIAL');
  });
  await sesion(a, a.familia, async sql => {
    const crisis = new PgCrisis(sql, catalogo);
    const recuperado = await crisis.buscar(a.estudiante, episodio.id);
    assert.deepEqual(recuperado, {
      ...seleccion, id: episodio.id, autorId: a.familia.id, perfilId: a.estudiante,
      momento: episodio.momento, tecnica: 'HORIZONTE', video: 'horizonte.mp4',
      efectividad: 'PARCIAL', valoradaEn: episodio.valoradaEn,
    });
    assert.ok(recuperado.valoradaEn instanceof Date);
    assert.ok((await crisis.conteos(a.estudiante)).some(r =>
      r.tecnica === 'HORIZONTE' && r.efectividad === 'PARCIAL' && r.cantidad === 1));
    assert.equal((await new PgPerfiles(sql).decisiones(a.estudiante))[0]?.decision, 'ACEPTAR');
  });
  const multimedia = await admin.query(`SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema=current_schema() AND (column_name ILIKE '%video%' OR udt_name IN ('bytea','_bytea','oid'))`);
  assert.deepEqual(multimedia.rows, []);
  const rutinas = await admin.query(`SELECT proname FROM pg_proc WHERE pronamespace=current_schema()::regnamespace`);
  assert.deepEqual(rutinas.rows, []);
  const triggers = await admin.query(`SELECT tgname FROM pg_trigger t JOIN pg_class c ON t.tgrelid=c.oid
    WHERE c.relnamespace=current_schema()::regnamespace AND NOT t.tgisinternal`);
  assert.deepEqual(triggers.rows, []);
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
      const indebida = await post('/auth/registro', { ...credenciales, rol: 'DECE_INCLUSION' });
      assert.equal(indebida.status, 400);
      const alta = await post('/auth/registro', { ...credenciales, rol: 'FAMILIA' });
      assert.equal(alta.status, 201);
      const login = await post('/auth/login', credenciales);
      assert.equal(login.status, 200);
      const { token } = z.object({ token: z.string() }).parse(await login.json());
      const nuevo = await post('/ninos', { alias: 'Luz', edad: 6,
        consentimiento: { version: '1.0.0', decision: 'ACEPTAR' } }, token);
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
