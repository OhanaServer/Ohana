import { randomBytes, scrypt } from 'node:crypto';
import { conexion } from './repositories/database';

// Contraseña ficticia exclusiva para pruebas locales con semillas (sin secretos reales).
export const CLAVE_SEMILLA_DEMO = 'ohana-demo-local-1234';

export interface InstitucionSemilla {
  id: string;
  nombre: string;
  cursoIngreso: { id: string; nombre: string };
  cursoSuperior: { id: string; nombre: string };
  dece: { id: string; correo: string };
  docente: { id: string; correo: string; nombre: string };
  representante: { id: string; correo: string };
  familia: { id: string; correo: string };
  psicologo: { id: string; correo: string };
  estudiantes: [
    { id: string; alias: string; edad: number; expedienteId: string; pautaId: string },
    { id: string; alias: string; edad: number; expedienteId: string; pautaId: string },
  ];
}

// Dos instituciones ficticias con UUID v4 deterministas para ejecución repetible e idempotente.
export const SEMILLAS_DEMO: readonly [InstitucionSemilla, InstitucionSemilla] = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    nombre: 'Ohana v1',
    cursoIngreso: { id: '00000000-0000-4000-8000-000000000002', nombre: 'Ingreso v1' },
    cursoSuperior: { id: '10000000-0000-4000-8000-000000000002', nombre: 'Básica Superior A' },
    dece: { id: '10000000-0000-4000-8000-000000000011', correo: 'dece.demo.a@example.test' },
    docente: { id: '10000000-0000-4000-8000-000000000012', correo: 'docente.demo.a@example.test', nombre: 'Docente Demo A' },
    representante: { id: '10000000-0000-4000-8000-000000000013', correo: 'representante.demo.a@example.test' },
    familia: { id: '10000000-0000-4000-8000-000000000014', correo: 'familia.demo.a@example.test' },
    psicologo: { id: '10000000-0000-4000-8000-000000000015', correo: 'psicologo.demo.a@example.test' },
    estudiantes: [
      {
        id: '10000000-0000-4000-8000-000000000021', alias: 'Sol Demo A', edad: 5,
        expedienteId: '10000000-0000-4000-8000-000000000031', pautaId: '10000000-0000-4000-8000-000000000041',
      },
      {
        id: '10000000-0000-4000-8000-000000000022', alias: 'Luna Control A', edad: 6,
        expedienteId: '10000000-0000-4000-8000-000000000032', pautaId: '10000000-0000-4000-8000-000000000042',
      },
    ],
  },
  {
    id: '20000000-0000-4000-8000-000000000001',
    nombre: 'Institución Semilla B',
    cursoIngreso: { id: '20000000-0000-4000-8000-000000000002', nombre: 'Inicial Demo B' },
    cursoSuperior: { id: '20000000-0000-4000-8000-000000000003', nombre: 'Básica Superior B' },
    dece: { id: '20000000-0000-4000-8000-000000000011', correo: 'dece.demo.b@example.test' },
    docente: { id: '20000000-0000-4000-8000-000000000012', correo: 'docente.demo.b@example.test', nombre: 'Docente Demo B' },
    representante: { id: '20000000-0000-4000-8000-000000000013', correo: 'representante.demo.b@example.test' },
    familia: { id: '20000000-0000-4000-8000-000000000014', correo: 'familia.demo.b@example.test' },
    psicologo: { id: '20000000-0000-4000-8000-000000000015', correo: 'psicologo.demo.b@example.test' },
    estudiantes: [
      {
        id: '20000000-0000-4000-8000-000000000021', alias: 'Brisa Demo B', edad: 4,
        expedienteId: '20000000-0000-4000-8000-000000000031', pautaId: '20000000-0000-4000-8000-000000000041',
      },
      {
        id: '20000000-0000-4000-8000-000000000022', alias: 'Río Control B', edad: 7,
        expedienteId: '20000000-0000-4000-8000-000000000032', pautaId: '20000000-0000-4000-8000-000000000042',
      },
    ],
  },
];

function derivarClaveDemo(): Promise<string> {
  const sal = randomBytes(16).toString('hex');
  return new Promise<string>((resolve, reject) => {
    scrypt(CLAVE_SEMILLA_DEMO, sal, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) => {
      if (err) reject(err);
      else resolve(`${sal}:${key.toString('hex')}`);
    });
  });
}

export function validarEntornoSemilla(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production' && env.OHANA_ALLOW_DEMO_SEED !== 'true') {
    throw new Error(
      'Ejecución de semillas demo bloqueada en NODE_ENV=production. ' +
      'Define OHANA_ALLOW_DEMO_SEED=true solo si necesitas cargar datos ficticios explícitamente.',
    );
  }
}

// Carga idempotente de 2 instituciones ficticias. Usa el propietario (no el rol restringido de la API).
export async function sembrarDemo(url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL) {
  validarEntornoSemilla();
  const claveHash = await derivarClaveDemo();
  const pool = conexion(url);
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(43527003)');
      for (const inst of SEMILLAS_DEMO) {
        await client.query(
          'INSERT INTO institutions (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
          [inst.id, inst.nombre],
        );
        await client.query(
          `INSERT INTO courses (institution_id, id, name, age_segment, intake)
           VALUES ($1, $2, $3, 'INFANTIL', true), ($1, $4, $5, 'ADOLESCENTE', false)
           ON CONFLICT (id) DO NOTHING`,
          [inst.id, inst.cursoIngreso.id, inst.cursoIngreso.nombre, inst.cursoSuperior.id, inst.cursoSuperior.nombre],
        );

        const cuentas = [
          { ...inst.dece, role: 'DECE_INCLUSION', displayName: null },
          { ...inst.docente, role: 'DOCENTE', displayName: inst.docente.nombre },
          { ...inst.representante, role: 'REPRESENTANTE', displayName: null },
          { ...inst.familia, role: 'FAMILIA', displayName: null },
          { ...inst.psicologo, role: 'PSICOLOGO', displayName: null },
        ] as const;

        for (const cuenta of cuentas) {
          await client.query(
            `INSERT INTO users (institution_id, id, role, correo, clave, display_name)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (id) DO NOTHING`,
            [inst.id, cuenta.id, cuenta.role, cuenta.correo, claveHash, cuenta.displayName],
          );
        }

        await client.query(
          `INSERT INTO teacher_assignments (institution_id, teacher_id, course_id, subject)
           VALUES ($1, $2, $3, 'Arte')
           ON CONFLICT DO NOTHING`,
          [inst.id, inst.docente.id, inst.cursoIngreso.id],
        );

        for (const est of inst.estudiantes) {
          await client.query(
            `INSERT INTO students (institution_id, id, course_id, familia_id, alias, edad)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (id) DO NOTHING`,
            [inst.id, est.id, inst.cursoIngreso.id, inst.representante.id, est.alias, est.edad],
          );
          await client.query(
            `INSERT INTO clinical_records (institution_id, id, student_id, notes)
             VALUES ($1, $2, $3, 'Nota sintética de semilla educativa.')
             ON CONFLICT (id) DO NOTHING`,
            [inst.id, est.expedienteId, est.id],
          );
          await client.query(
            `INSERT INTO classroom_guidelines (institution_id, id, student_id, subject, guidance, authorized)
             VALUES ($1, $2, $3, 'Arte', 'Ofrecer espacio tranquilo y anticipar el cambio.', true)
             ON CONFLICT (id) DO NOTHING`,
            [inst.id, est.pautaId, est.id],
          );

          const consentimientos = [
            { destinatarioId: inst.representante.id, finalidad: 'REGISTRO_ABC', version: '1.1.0' },
            { destinatarioId: inst.docente.id, finalidad: 'INTERVENCION', version: '1.1.0' },
            { destinatarioId: inst.dece.id, finalidad: 'HISTORIAL', version: '1.1.0' },
            { destinatarioId: inst.dece.id, finalidad: 'ANALISIS_LOCAL', version: '1.0.0' },
          ] as const;
          for (const c of consentimientos) {
            await client.query(
              `INSERT INTO consentimientos_lopdp
                 (institution_id, perfil_id, autorizante_id, destinatario_id, finalidad, version, decision)
               SELECT $1, $2, $3, $4, $5, $6, 'ACEPTAR'
               WHERE NOT EXISTS (
                 SELECT 1 FROM consentimientos_lopdp
                 WHERE institution_id = $1 AND perfil_id = $2
                   AND destinatario_id = $4 AND finalidad = $5
               )`,
              [inst.id, est.id, inst.representante.id, c.destinatarioId, c.finalidad, c.version],
            );
          }
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  sembrarDemo()
    .then(() => console.log('Semillas demo verificadas para 2 instituciones ficticias.'))
    .catch((error: unknown) => {
      const msg = error instanceof Error && error.message.includes('OHANA_ALLOW_DEMO_SEED')
        ? error.message
        : 'No se pudieron cargar las semillas. Revisa MIGRATION_DATABASE_URL y permisos.';
      console.error(msg);
      process.exitCode = 1;
    });
}
