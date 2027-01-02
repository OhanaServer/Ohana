# Ohana · API REST v1

Backend de [OH-2](https://arquitectura5.atlassian.net/browse/OH-2) para acompañamiento educativo, con aislamiento institucional de [OH-10](https://arquitectura5.atlassian.net/browse/OH-10). El primer recorrido funciona con NestJS, PostgreSQL y dos recursos locales. Usa exclusivamente datos ficticios para las pruebas.

## Verificación desde un clon limpio

Se necesita Node.js 22.14 o superior y PostgreSQL 14 o superior con sus binarios de servidor. En Windows se buscan las versiones 18 a 14 en Program Files. En otros entornos configura `PG_BIN` o agrega los binarios al PATH. Ejecuta desde la raíz del repositorio.

```powershell
Set-Location backend
npm ci --ignore-scripts
npm run lint
npm run build
npm test
```

`npm test` compila y ejecuta las cuatro suites de pruebas unitarias, ABC, instituciones con RLS y contrato OpenAPI. Las pruebas generan una clave JWT aleatoria que solo dura la ejecución. El contrato incluye las pruebas HTTP de autenticación y autorización de OH-12. Para ejecutarlas por separado usa `npm run test:unit`, `npm run test:rls` o `npm run test:contract`. `npm run test:e2e` incluye ABC, instituciones y contratos.

Las pruebas de integración crean clústeres temporales con contraseña aleatoria y escucha local. ABC e instituciones comprueban que las migraciones se puedan repetir. ABC también reinicia Nest sobre el mismo PostgreSQL. Al finalizar se detienen y eliminan los clústeres. `initdb` requiere un usuario del sistema sin privilegios de root.

La alternativa externa requiere dos conexiones a la misma base exclusiva de pruebas. `TEST_DATABASE_URL` aprovisiona los esquemas y los datos ficticios, por lo que necesita crear esquemas y cargar datos con RLS forzada. `TEST_APP_DATABASE_URL` debe corresponder a un usuario independiente sin privilegios especiales. Las suites usan esquemas aleatorios y los eliminan al finalizar. Las comprobaciones de aislamiento y la API utilizan la conexión restringida. El servidor temporal automático incluye ambos usuarios.

## Ejecución local

Usa dos cuentas distintas en una base dedicada. El propietario ejecuta migraciones. La cuenta de ejecución debe tener LOGIN, sin SUPERUSER, BYPASSRLS, propiedad de tablas, permisos DDL o pertenencia al rol propietario. El administrador puede crearla una vez desde psql, asignando la contraseña mediante la orden interactiva.

```sql
CREATE ROLE ohana_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
\password ohana_app
```

Desde `backend/`, después de compilar, configura las conexiones en PowerShell 7. Utiliza el formato `postgresql://usuario:clave@127.0.0.1:5432/ohana`. Mantén las credenciales fuera del repositorio.

```powershell
$env:MIGRATION_DATABASE_URL = Read-Host 'URL del propietario' -MaskInput
$env:OHANA_APP_ROLE = 'ohana_app'
npm run migrate
Remove-Item Env:MIGRATION_DATABASE_URL
$env:DATABASE_URL = Read-Host 'URL de ohana_app' -MaskInput
$env:OHANA_JWT_SECRET = Read-Host 'Clave JWT en Base64' -MaskInput
npm start
```

El migrador aplica permisos a `OHANA_APP_ROLE` y registra los archivos aplicados en `migraciones`. Ante un error revierte el lote completo. La actualización de una base de OH-2 conserva los UUID y asigna los registros históricos a una institución de transición. Antes de actualizar datos reales, valida que pertenezcan a una sola institución y prepara un respaldo. La reversión de una actualización ya confirmada requiere restaurar el respaldo. No se incluye un script que elimine datos institucionales.

La migración es explícita, transaccional y repetible. Mantén `migrations/` y `assets/` junto a `dist/`. La API escucha en 127.0.0.1, con puerto 3000 o el definido en `PORT`. El [contrato OpenAPI 3.1](http://127.0.0.1:3000/api/v1/openapi.json) está disponible durante la ejecución. La ayuda pública y los MP4 no requieren sesión ni acceso a PostgreSQL durante la consulta.

## [OH-12](https://arquitectura5.atlassian.net/browse/OH-12) · Sesiones y permisos

`OHANA_JWT_SECRET` es obligatorio y debe contener al menos 32 bytes aleatorios codificados en Base64. Para una instancia de desarrollo se puede generar una clave temporal en PowerShell con `$env:OHANA_JWT_SECRET = node -p "require('node:crypto').randomBytes(32).toString('base64')"`. En despliegue usa el gestor de secretos. Conserva la clave entre reinicios para mantener las sesiones. Su rotación invalida los JWT anteriores. Las sesiones opacas de OH-11 requieren iniciar sesión de nuevo.

Ambos inicios de sesión reciben únicamente correo y clave. El servidor toma la institución de `OHANA_INSTITUTION_ID` y el rol de la cuenta consultada por RLS. La respuesta conserva `id`, `rol`, `token` y `vence`. El JWT firmado con HS256 dura ocho horas e incluye `userId`, `institutionId`, `role`, `sub`, `jti`, `iss`, `aud`, `iat` y `exp`. La API verifica la firma y los campos, y contrasta la huella de la sesión y el rol actual en PostgreSQL en cada solicitud. Los permisos se consultan dentro de la transacción del perfil.

Para [OH-30](https://arquitectura5.atlassian.net/browse/OH-30), lee `GET /avisos` y registra cada decisión en `POST /consentimientos`. El aviso 1.1.0 explica las pautas de aula y la delegación al DECE. La aceptación de REGISTRO_ABC de 1.0.0 conserva su alcance. Las delegaciones opcionales anteriores requieren una nueva aceptación explícita. La falta de una decisión vigente, RECHAZAR y RETIRAR impiden el uso, incluso con una sesión ya iniciada. La consulta de avisos, el catálogo y los videos locales siguen disponibles sin sesión.

## [OH-35](https://arquitectura5.atlassian.net/browse/OH-35) · Análisis pedagógico con motor local y adaptador Gemini

`MotorAnalisisIAPort` recibe una categoría general anonimizada y una señal de cancelación. Por defecto (`IA_PROVIDER=local`), NestJS inyecta `MotorPedagogicoLocal`, que selecciona un ajuste mediante reglas deterministas sin conexiones externas, claves ni red. Usa únicamente datos sintéticos.

El adaptador `GeminiApiAdapter` (implementado con `fetch` nativo de Node.js, sin SDKs adicionales) se activa únicamente con `IA_PROVIDER=gemini` y usa el encabezado `x-goog-api-key` y `AbortSignal.timeout`. Variables de entorno (documentadas vacías/por defecto en `.env.example`):

- `IA_PROVIDER`: `local` (por defecto) o `gemini`.
- `GEMINI_API_KEY`: clave API de Gemini (nunca se envía en la URL ni se registra en logs).
- `GEMINI_MODEL`: modelo a invocar (por defecto `gemini-2.5-flash`).
- `GEMINI_API_BASE_URL`: URL base (por defecto `https://generativelanguage.googleapis.com`).
- `GEMINI_TIMEOUT_MS`: tiempo máximo de espera en milisegundos (por defecto `8000`).

El consentimiento `ANALISIS_LOCAL` se reserva estrictamente para el motor local determinista (`"Sin envío externo"`). Para habilitar envíos externos anonimizados con `IA_PROVIDER=gemini`, se requiere la finalidad independiente y opcional `ANALISIS_EXTERNO_IA` (desactivada por defecto). Si el perfil solo tiene `ANALISIS_LOCAL` o retiró `ANALISIS_EXTERNO_IA`, el servidor bloquea la transmisión con `403` sin realizar llamadas HTTP a Gemini.

Desde `backend/`, ejecuta `npm run build` y `npm run migrate` con el propietario y `OHANA_APP_ROLE` antes de iniciar la API. La migración `006_analisis_local.sql` agrega `ANALISIS_LOCAL` y `007_analisis_externo.sql` agrega `ANALISIS_EXTERNO_IA`, ambas con restricciones RLS independientes. Conservan la versión del aviso general y la superficie de las rutas anteriores.

### Acceso y retiro

Las rutas requieren JWT. Se usan el usuario, el rol y la institución de la sesión verificada. La persona titular puede consultar los avisos específicos y sus decisiones incluso después de retirar el permiso base.

| Ruta bajo `/api/v1/ninos/{id}` | Uso |
| --- | --- |
| `GET /consentimiento-analisis` | La familia o representante titular consulta la finalidad local (`ANALISIS_LOCAL`), su versión, destinatarios y retiro. |
| `POST /consentimiento-analisis` | El titular envía `destinatarioId`, `version` del aviso local y `decision` con `ACEPTAR`, `RECHAZAR` o `RETIRAR`. Aceptar requiere una delegación de historial vigente al mismo profesional. |
| `GET /consentimiento-analisis-externo` | La familia o representante titular consulta la finalidad opcional de envío externo anonimizado (`ANALISIS_EXTERNO_IA`), su versión, destinatarios y retiro. |
| `POST /consentimiento-analisis-externo` | El titular autoriza, rechaza o retira el envío externo anonimizado (`ANALISIS_EXTERNO_IA`). Independiente de `ANALISIS_LOCAL`; aceptar requiere `HISTORIAL` vigente al mismo profesional. |
| `POST /analisis` | Psicología o DECE/Inclusión con historial y autorización `ANALISIS_LOCAL` (motor local) o `ANALISIS_EXTERNO_IA` (cuando `IA_PROVIDER=gemini`). Solo admite `{"ambito":"AULA"}` o `{"ambito":"GENERAL"}`. El ámbito orienta la revisión y no indica dónde ocurrió el episodio. |
| `GET /reporte-basico` | Titular o profesional con acceso al historial. Devuelve conteos JSON de episodios, respuestas y valoraciones ausentes. No genera un PDF. |

Renovar el registro base o el historial requiere volver a autorizar el análisis. El servicio comprueba los permisos antes de consultar los antecedentes y antes de entregar el resultado. Libera la conexión y el bloqueo del perfil mientras espera al motor.

### Minimización, auditoría y revisión

La consulta proyecta únicamente el antecedente de hasta 20 registros recientes del perfil. La capa de anonimización rechaza campos inesperados y valores fuera del catálogo. El piloto exige un mínimo de tres coincidencias y mayoría estricta para generalizar a `AMBIENTE`, `TRANSICIONES` o `TIEMPOS`. Si predomina `OTRO`, hay empate o faltan datos, responde 422. Este umbral es una decisión de diseño y por sí solo no acredita anonimato estadístico.

Los eventos de análisis van a la salida estándar con solo `evento` y `resultado`. Se omiten identificadores, contexto, cuerpo, errores originales y borradores. El despliegue gestiona la conservación de estos eventos. La constancia de consentimiento se guarda por separado en PostgreSQL.

Solo se aceptan códigos de ajuste previstos. El servidor redacta las observaciones, sugerencias y límites, y fija cuatro referencias para revisión profesional. El servidor devuelve cada borrador en estado `PENDIENTE_VALIDACION_HUMANA` con `requiereValidacionHumana: true` y `exportable: false`. El análisis general no se aprueba ni se exporta. La validación del DIAC corresponde a un flujo independiente del DECE. Una salida imprevista devuelve 502. Un fallo o espera superior a 1,5 segundos devuelve 503. El registro ABC, los videos y el reporte básico son independientes.

Referencias para contrastar barreras de participación en la [LOEI, art. 47 de la edición consultada](https://educacion.gob.ec/wp-content/uploads/downloads/2024/01/Ley-organica-de-educacion-intercultural-LOEI-reformada.pdf#page=49), planificación individual en el [acuerdo sobre DIAC, arts. 12 y 13](https://educacion.gob.ec/wp-content/uploads/downloads/2022/10/Acuerdo-No-MINEDUC-ME-2016-00122-A_Codificado.pdf#page=6), ajustes del entorno en los [lineamientos de atención a NEE, arts. 7 a 9](https://educacion.gob.ec/wp-content/uploads/downloads/2023/11/MINEDUC-MINEDUC-2023-00084-A.pdf#page=6) y bienestar en el ámbito educativo en la [Ley Orgánica de Salud Mental, p. 8](https://educacion.gob.ec/wp-content/uploads/downloads/2024/07/LEY-ORGANICA-SALUD-MENTAL.pdf#page=8). Verificar vigencia, pertinencia institucional y revisión jurídica antes de cualquier uso real.

## Instituciones y privacidad

- `002_institutions.sql` convierte `usuarios` y `perfiles_ninos` en `users` y `students`, con referencias compuestas por institución. Crea además `institutions`, `courses`, `teacher_assignments`, `clinical_records` y `classroom_guidelines`. Conserva la relación con consentimientos, sesiones y episodios.
- La institución de transición usa `00000000-0000-4000-8000-000000000001`. Para otra institución, aprovisiona su registro y un curso de ingreso con `intake=true` y `age_segment='INFANTIL'`. Configura `OHANA_INSTITUTION_ID` en la instancia de Nest correspondiente. El esquema también admite cursos `ADOLESCENTE`. El alta por REST v1 conserva el rango de 3 a 8 años.
- Para mantener el contrato HTTP se usa una instancia de la API por institución sobre una base compartida. El servidor toma la institución de su configuración y el actor de la sesión autenticada. Solo el backend de confianza debe disponer de la conexión de aplicación. Las variables de sesión no autentican clientes SQL independientes.
- `003_rls.sql` activa y fuerza RLS en diez tablas. El adaptador usa `set_config(..., true)` con parámetros en cada transacción antes de ejecutar consultas. El contexto desaparece tras COMMIT o ROLLBACK. Véanse las referencias oficiales de PostgreSQL sobre [políticas RLS](https://www.postgresql.org/docs/17/ddl-rowsecurity.html) y [configuración transaccional](https://www.postgresql.org/docs/17/functions-admin.html).
- Al actualizar desde OH-10 u OH-11, vuelve a ejecutar `npm run migrate` con el propietario y `OHANA_APP_ROLE`. La revisión 3 de `003_rls.sql` sustituye las políticas previas en la misma transacción. La función de consentimiento devuelve un booleano y usa una política de lectura del propietario separada de la del rol de aplicación para evitar recursión.
- En PostgreSQL, `FAMILIA` y `REPRESENTANTE` acceden a sus propios estudiantes. `DOCENTE` requiere asignación al curso. `PSICOLOGO` necesita una delegación vigente posterior al consentimiento base. Al cambiar la versión del aviso, actualiza también las versiones aceptadas en `app_psychologist_consent` y `episode_consent` mediante una migración. NestJS comprueba la finalidad de cada operación.
- El operador autorizado aprovisiona las cuentas profesionales y las asignaciones. Solo `DECE_INCLUSION` de la institución puede gestionar expedientes y pautas. El docente lee las pautas autorizadas del curso asignado que sean generales o de su materia. El rol `PSICOLOGO` carece de acceso clínico.
- La API solo consulta y cierra la sesión correspondiente a la huella recibida. La depuración de sesiones vencidas queda a cargo del operador de mantenimiento con permisos administrativos. El inicio de sesión ya no ejecuta una limpieza global.
- Las pruebas G1 a G4 verifican el esquema, el aislamiento en ambos sentidos, el control de pautas y expedientes y la continuidad ABC. También se comprueban el rollback ante un fallo, la actualización de una base histórica y dos instancias HTTP sobre la misma base.

## [OH-76](https://arquitectura5.atlassian.net/browse/OH-76) · Directorio escolar

En una instalación de OH-12, compila y ejecuta `npm run migrate` con el propietario y `OHANA_APP_ROLE` antes de iniciar la nueva API. La migración `004_directorio.sql` agrega `users.display_name` opcional y la vista `directory_teachers`. El operador puede registrar el nombre visible del docente. Mientras esté pendiente, `nombre` vale `null`. La vista solo devuelve el identificador y ese nombre. La política adicional se aplica al propietario de la vista y conserva el acceso restringido de la API a la tabla de cuentas.

Usa el JWT de `POST /api/v1/auth/institucional`. Cada consulta recibe la institución, el usuario y el rol de la sesión verificada dentro de su transacción. Las cuatro respuestas son objetos con una lista, vacía cuando no hay coincidencias. Consulta los ejemplos sintéticos en [OpenAPI v1](contracts/openapi.v1.json).

| GET bajo `/api/v1` | Rol | Lista y campos |
| --- | --- | --- |
| `/cursos` | `DECE_INCLUSION` | `cursos` con `id`, `nombre` y `age_segment` (`INFANTIL` o `ADOLESCENTE`) |
| `/docentes` | `DECE_INCLUSION` | `docentes` con `id` y `nombre` |
| `/estudiantes` | `DECE_INCLUSION` | `estudiantes` con `id`, `alias`, `cursoId` y `cursoNombre`. El filtro `?cursoId=<UUID v4>` es opcional |
| `/docentes/me/estudiantes` | `DOCENTE` | Mismos campos de `estudiantes`. Cada estudiante aparece una vez aunque el docente imparta varias materias del curso |

En OH-16, omite `cursoId` para limpiar el filtro. Un curso propio sin estudiantes devuelve `200` con `{"estudiantes":[]}`. Un curso ajeno o inexistente recibe el mismo `403`. Un UUID inválido, un filtro repetido o cualquier parámetro adicional genera `400`. Un JWT ausente o de otra institución recibe `401` y un rol sin permiso recibe `403`.

En OH-17, la ruta `/me` no admite parámetros, incluido `docenteId`. La asignación se consulta en cada solicitud, por lo que un retiro surte efecto con el mismo JWT. El directorio solo cubre el listado escolar. Las pautas de aula, el historial y los episodios mantienen sus controles de consentimiento independientes. Ninguna consulta del directorio lee `clinical_records`.

## Publicar y verificar el contrato de OH-11

La entrega v2.0.0 conserva el prefijo `/api/v1`. El [documento versionado](contracts/openapi.v1.json) y `GET /api/v1/openapi.json` publican la misma especificación OpenAPI 3.1 con ejemplos ficticios. La versión del aviso de consentimiento se consulta en `GET /api/v1/avisos` y evoluciona por separado.

Desde `backend/`, ejecuta `npm run test:contract`. La prueba compara el documento HTTP con el archivo, valida su estructura con Swagger Parser, comprueba rutas, métodos y autenticación contra NestJS, y valida los ejemplos y respuestas HTTP con Ajv y PostgreSQL temporal. Verifica también errores de sesión, permisos, entrada y recursos ausentes, incluida la ocultación de fallos SQL.

Para publicar una ampliación compatible, modifica los DTO y la definición en `src/openapi/`, añade la prueba HTTP y ejecuta `npm run openapi:export`. Revisa el diferencial del JSON y vuelve a ejecutar las pruebas. El chequeo nunca regenera su propia referencia.

El job `api` de `CI Ohana` ejecuta las pruebas con PostgreSQL 16 y una cuenta `ohana_app` sin privilegios de propietario ni BYPASSRLS. Para comprobar la compatibilidad, recupera el JSON de la base del PR cuando ya existe. `OPENAPI_BASE` permite repetir esa comparación localmente con la ruta a una copia previa. Se admiten operaciones nuevas y cambios de ejemplos. Las firmas de las operaciones ya publicadas quedan protegidas, incluidos parámetros, cuerpos, seguridad y respuestas. Conserva v1 y publica los cambios incompatibles con una versión de ruta independiente.

## [OH-40](https://arquitectura5.atlassian.net/browse/OH-40) · Voz, chat, DIAC y tres toques

Las rutas de esta sección requieren JWT y usan `/api/v1/ninos/{id}`. El UUID v4 de la ruta es el `student_id` del directorio. El servidor toma la institución y el rol de la sesión. Consulta los [contratos para integrar las pantallas](contracts/aula-diac.md) y [OpenAPI v1](contracts/openapi.v1.json).

| Método y sufijo | Entrada de ejemplo | Resultado (200 salvo indicación) |
| --- | --- | --- |
| `POST /voz` | Bytes `audio/pcm` del dictado «ruido llanto pausa» | Selección ABC para revisar. No crea un episodio |
| `POST /voz?modo=libre` | Dictado del adulto en PCM, docente o DECE | Texto editable y `registrado: false` |
| `POST /observaciones` | `{"texto":"Solicitó una pausa."}` | Observación con autor y fecha del servidor (201) |
| `GET /observaciones` | `limite` y `desde` opcionales | `observaciones` del estudiante por fecha descendente |
| `GET /expedientes` | Sin cuerpo, solo DECE | `expedientes` con identificadores del estudiante, sin notas |
| `POST /chat` | `{"consulta":"¿Cómo anticipar un cambio?"}` | `student_id`, `respuesta` y `requiereValidacionHumana: true` |
| `POST /diac` | `{"expedienteId":"00000000-0000-4000-8000-000000000009","grado":2}` | Borrador con campos editables, referencias, límites y estado pendiente |
| `POST /diac/validar` | `expedienteId`, `grado`, `campos` revisados y `aprobado: true` | `VALIDADO_DECE`, versión incremental y `validadoEn` (201) |
| `PUT /crisis/tres-toques` | `{"antecedente":"RUIDO","conducta":"LLANTO","consecuencia":"PAUSA","efectividad":"NO"}` | `episodio` con `id`, `tecnica`, `video`, `cerradoEn` y valoración, más el `aviso` |

**Acceso al aula.** El docente requiere asignación al curso e `INTERVENCION` vigente. El DECE necesita `HISTORIAL` vigente para ese perfil. Ambos pueden dictar en modo libre y registrar o consultar observaciones. Solo el docente tiene acceso al dictado ABC y al chat. La familia puede retirar los permisos en `POST /consentimientos`. Se revalidan al entregar el dictado o el chat y en cada operación de lectura o escritura.

**Chat.** Reconoce llanto, frustración, bloqueo, ruido, cambios, esperas y pausas. Si la intención es desconocida pide precisar la consulta. Solo una solicitud explícita de pauta puede usar las pautas autorizadas por curso y materia. No guarda conversaciones, no accede a notas clínicas y no remite la consulta a Gemini. Al cambiar de perfil, cancelar lo pendiente y descartar las respuestas cuyo `student_id` difiera del activo.

**Dictado opcional del adulto.** En modo ABC, enviar una frase con una opción de cada grupo en orden. Con `?modo=libre`, dictar sin la gramática de crisis. Usar PCM mono firmado de 16 bits little-endian a 16 kHz, sin cabecera WAV, compresión, JSON, base64 ni multipart. El máximo son ocho segundos (256000 bytes). El plazo de lectura y reconocimiento es de diez segundos. El servidor procesa hasta dos dictados simultáneos por instancia y devuelve 503 si está ocupado o falta el motor.

| Antes | Conducta | Después |
| --- | --- | --- |
| ruido, cambio, espera, otro | llanto, se cubre los oídos, se aleja, otra | pausa, menos ruido, acompañamiento, otra |

Ejemplo de respuesta a `POST /voz`

```json
{
  "student_id": "00000000-0000-4000-8000-000000000001",
  "abc": { "antecedente": "RUIDO", "conducta": "LLANTO", "consecuencia": "PAUSA" },
  "requiereValidacionHumana": true,
  "registrado": false
}
```

El proceso local lee el audio por entrada estándar. Devuelve códigos ABC o una transcripción editable según el modo. Los trozos y el búfer se sobrescriben con ceros y una cancelación o un vencimiento detienen el proceso nativo. El endpoint de voz no escribe grabaciones, transcripciones ni mensajes de audio en archivos, PostgreSQL, logs, colas o MinIO. Antes de un despliegue, verificar que proxies, trazas, volcados y configuración del sistema operativo tampoco conserven cuerpos. La prueba cubre el proceso de aplicación y sus adaptadores.

**Continuidad y cierre.** Mantener disponible `GET /api/v1/catalogo` y sus videos locales incluso sin sesión, audio o IA. Ante cancelación, desconexión, 422 o 503, pasar a la selección visual. Generar una clave UUID v4 por intento y conservarla durante los reenvíos. El PUT requiere, por ejemplo, `Idempotency-Key: 00000000-0000-4000-8000-000000000004`. Registrar y cerrar comparte una transacción con bloqueo de perfil. Si ya se abrió con `POST /api/v1/crisis` usando esa clave, se cierra el mismo episodio. El mismo autor, perfil, clave y contenido recuperan el cierre original. Si cambia la observación o la valoración se recibe 409. Omitir `efectividad` equivale a `null` y cierra sin puntuar. Consultar el orden actualizado en `GET /api/v1/ninos/{id}/catalogo`.

**DECE/Inclusión.** El DIAC comprueba la existencia del expediente asociado al estudiante sin leer sus notas. Requiere `HISTORIAL` y el permiso específico del motor de OH-35. Se conserva el umbral de tres coincidencias y mayoría estricta en los últimos 20 antecedentes. Solo sale una categoría. Solo un fallo o timeout del proveedor externo admite respaldo con permiso independiente `ANALISIS_LOCAL` y se indica con `respaldoLocal: true`. Un resultado no permitido se rechaza. Los grados 1, 2 y 3 ofrecen propuestas diferenciadas de acceso, metodología y objetivos individuales. Editar en el cliente `campos.objetivo`, `estrategia`, `evaluacion` y `apoyo`. El servidor devuelve `editable: true`, `aprobado: false`, `requiereValidacionHumana: true` y `exportable: false`. Ese borrador no se guarda al generarlo. La aprobación requiere una acción humana separada en `POST /diac/validar`.

**Migración 008.** Después de compilar, ejecutar `npm run migrate` con la cuenta de migraciones y `OHANA_APP_ROLE` antes de iniciar la API. `008_aula_diac.sql` agrega `observaciones_aula` y `diac_validaciones` con RLS y versiones por expediente. Emplear datos sintéticos en pruebas. Antes de usar datos reales, revisar el alcance de los permisos y avisos, la conservación de textos y el acceso institucional.

Los errores contienen únicamente `code`, `message` y `traceId`. Un cuerpo o UUID inválido devuelve 400, una sesión inválida 401 y la falta de vínculo o permiso 403, incluso para un perfil inexistente. El 404 del DIAC solo se emite dentro de un perfil autorizado si no se encuentra ese expediente. El 413 indica exceso de tamaño, el 422 indica dictado incompleto o contexto insuficiente, el 502 indica una salida no permitida y el 503 indica indisponibilidad.

### Comprobar el reconocedor sin micrófono

El procesamiento de voz necesita una [biblioteca Vosk](https://github.com/alphacep/vosk-api/releases/tag/v0.3.45) local de la arquitectura de Node y el [modelo de español pequeño](https://alphacephei.com/vosk/models) con gramática configurable. La API no los descarga al ejecutarse. Instalar las dependencias de npm antes de preparar los binarios. Mantener los archivos del motor fuera del índice. En Windows se probó la siguiente disposición dentro de `backend/`, con ambos paquetes ya descomprimidos.

```powershell
$env:VOSK_LIBRARY = (Resolve-Path 'node_modules/.ohana-voz/vosk-win64-0.3.45/libvosk.dll').Path
$env:VOSK_MODEL = (Resolve-Path 'node_modules/.ohana-voz/vosk-model-small-es-0.42').Path
npm run lint
npm run build
npm run test:contract
npm test
```

En otros entornos definir ambas variables con rutas absolutas a la biblioteca y al directorio del modelo. Con ambas variables la prueba HTTP G1 usa meSpeak y Vosk para sintetizar y reconocer en memoria. Sin ellas se sustituye el puerto de reconocimiento con datos ficticios para CI. La API sin motor devuelve 503 en voz. Los ensayos de timeout y desconexión usan un adaptador que ignora la cancelación. El proveedor Gemini se simula con un servidor HTTP local.

## Contrato de integración

Todas las rutas parten de `/api/v1`. Envía JSON con las propiedades indicadas, sin campos extra, salvo el PCM binario de voz. En las rutas protegidas usa `Authorization: Bearer <token>`. Los identificadores son UUID v4. Las respuestas de error tienen exclusivamente `code`, `message` y `traceId`.

| Operación | Acceso y resultado |
| --- | --- |
| GET /avisos | Texto vigente, alcance, finalidades, acceso y retiro |
| POST /auth/registro | Correo, clave de 12 a 128 caracteres y rol `FAMILIA`. Otros roles reciben HTTP 400. Devuelve id y rol |
| POST /auth/login | FAMILIA, DOCENTE y PSICOLOGO. Conserva los roles del contrato original |
| POST /auth/institucional | REPRESENTANTE, DOCENTE y DECE_INCLUSION con cuenta aprovisionada |
| POST /auth/logout | Invalida la sesión del JWT presentado |
| GET /ninos/{id}/pautas | DOCENTE con INTERVENCION vigente. Solo pautas autorizadas de su curso, generales o de su materia |
| POST /ninos | FAMILIA o REPRESENTANTE crea un perfil con alias, edad entera de 3 a 8 y aceptación de REGISTRO_ABC |
| GET /ninos | FAMILIA recupera sus perfiles con consentimiento vigente |
| GET, PUT /ninos/{id} | La familia titular consulta o actualiza alias y edad |
| GET /consentimientos?perfilId={id} | Historial de decisiones para la familia titular, incluso después del retiro |
| POST /consentimientos | La familia titular registra ACEPTAR, RECHAZAR o RETIRAR por destinatario y finalidad |
| GET /autorizaciones?perfilId={id} | Devuelve únicamente los permisos efectivos `intervencion` e `historial` de la sesión. Sin permiso vigente devuelve 403. Cada operación vuelve a verificar el acceso. |
| GET /catalogo · GET /videos/{clave} | Ayuda pública y MP4 locales, con rangos de bytes |
| GET /ninos/{id}/catalogo | Orden personalizado para quien puede intervenir |
| POST /crisis | Registra las tres selecciones y devuelve episodioId, tecnica, video, guia y aviso |
| PUT /ninos/{id}/crisis/{episodioId}/valoracion | El autor con acceso vigente cierra el episodio con SI, PARCIAL o NO. Repetir el valor es idempotente |
| PUT /ninos/{id}/crisis/{episodioId}/cierre | El mismo autor puede cerrar con una respuesta, con `{"efectividad":null}` o con `{}`. Devuelve el episodio con `cerradoEn` |
| GET /ninos/{id}/historial | Titular, PSICOLOGO o DECE_INCLUSION con permiso HISTORIAL. Orden descendente, desde=0 y limite=25 por defecto, máximo 100 |

La sesión identifica al adulto. El rol por sí solo no otorga acceso a perfiles ajenos. INTERVENCION permite a un DOCENTE o PSICOLOGO asignado registrar y valorar episodios propios. HISTORIAL se delega a una cuenta concreta de PSICOLOGO o DECE_INCLUSION de la institución. La API no expone expedientes clínicos. El registro base se refiere al titular. Su retiro suspende el uso del perfil. Una nueva aceptación requiere volver a otorgar las delegaciones. La consulta de decisiones sigue disponible para gestionar el consentimiento. El sistema conserva las decisiones y los registros previos.

Los errores distinguen entrada inválida (400), autenticación (401), permisos (403), recurso ausente dentro de un perfil permitido (404) y conflicto (409). Un perfil inexistente produce el mismo 403 que uno ajeno. No se exponen alias, identificadores solicitados, contenido del episodio ni errores SQL en las denegaciones.

### Ejemplos sintéticos

Lee primero GET /avisos. Usa su versión en los consentimientos. Registra un adulto y reutiliza solo correo y clave para iniciar sesión.

```json
{"correo":"familia@example.test","clave":"ejemplo-ficticio-123","rol":"FAMILIA"}
```

Crea el perfil y sustituye los UUID ilustrativos por los recibidos en cada operación.

```json
{"alias":"Sol","edad":5,"consentimiento":{"version":"1.1.0","decision":"ACEPTAR"}}
```

Para delegar el historial a una cuenta de psicología, envía a POST /consentimientos

```json
{"perfilId":"00000000-0000-4000-8000-000000000001","destinatarioId":"00000000-0000-4000-8000-000000000002","version":"1.1.0","finalidad":"HISTORIAL","decision":"ACEPTAR"}
```

En POST /crisis, el encabezado opcional `Idempotency-Key` acepta un UUID v4. Usa la misma clave al reenviar el mismo episodio. La misma clave con otras selecciones en el mismo perfil y autor genera 409.

```json
{"perfilId":"00000000-0000-4000-8000-000000000001","antecedente":"RUIDO","conducta":"LLANTO","consecuencia":"PAUSA"}
```

Usa la ruta relativa de `video` para recuperar el MP4. La guía está dirigida al adulto. Para valorar envía al PUT del episodio

```json
{"efectividad":"NO"}
```

## [OH-13](https://arquitectura5.atlassian.net/browse/OH-13) · Cierre y catálogo de calma

Desde `backend/`, compila y ejecuta `npm run migrate` con el propietario y `OHANA_APP_ROLE` antes de iniciar la API actualizada. La migración `005_cierre.sql` agrega la fecha de cierre y restringe el acceso a episodios según el consentimiento vigente. Solo el autor con `INTERVENCION` puede cerrar. El acceso a `HISTORIAL` por sí solo permite consultar el historial.

Usa `PUT /api/v1/ninos/{id}/crisis/{episodioId}/cierre` con un objeto JSON. La técnica y el perfil provienen del episodio registrado. La ruta anterior `/valoracion` conserva el cuerpo obligatorio con una de las tres respuestas.

| Cuerpo de cierre | Resultado |
| --- | --- |
| `{"efectividad":"SI"}`, `{"efectividad":"PARCIAL"}` o `{"efectividad":"NO"}` | Guarda la respuesta exacta. La próxima consulta del catálogo y el siguiente episodio usan el nuevo orden. |
| `{}` o `{"efectividad":null}` | Registra el cierre con `efectividad` y `valoradaEn` en `null`. Se excluye de la suma y del número de respuestas. |

Repetir el mismo cierre devuelve el resultado original. Cambiarlo, incluso después de omitir la respuesta, devuelve 409. Un episodio de otro autor o inexistente en un perfil permitido devuelve 404. El historial v1 conserva su formato. En episodios anteriores a OH-13, `cerradoEn` recupera la fecha de valoración si existe.

## [OH-43](https://arquitectura5.atlassian.net/browse/OH-43) · Resguardo documental en MinIO e importación escolar

Las migraciones `009_documentos_privados.sql` y `010_importaciones_escolares.sql` incorporan `private_documents`, `student_imports` e `imported_students_map` con `FORCE RLS` por institución y permiten `students.familia_id` nulo para estudiantes importados antes de vincular su representante (RLS falla cerrado para `FAMILIA`, `REPRESENTANTE`, `PSICOLOGO` y `consentimientos_lopdp`).

- **Documentos privados (`POST /documentos`, `GET /documentos`, `GET /documentos/{id}/contenido`):** exclusivos de `DECE_INCLUSION` dentro de su propia institución (alineado con `OH-10` / `clinical_records` y sin ampliar el alcance de `HISTORIAL` del aviso `1.1.0` para `PSICOLOGO`). Se almacenan en MinIO usando credenciales dedicadas (`MINIO_ACCESS_KEY`/`MINIO_SECRET_KEY`, sin fallback a `MINIO_ROOT_*`), con claves opacas `inst/<institution_id>/<uuid>`, sin URLs públicas ni nombres originales en PostgreSQL. Solo se aceptan PDF (cabecera `%PDF-x.y` y marcador `%%EOF`), CSV y XLSX (máx. 5 MiB; lectura acotada en streaming y validación anti zip-bomb del directorio central + `zlib` antes de `exceljs`); se rechazan audio de crisis y grabaciones de menores. La descarga se proxifica con `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` y `Content-Disposition: attachment`. Otras instituciones reciben `404` sin exponer contenido ni URL.
- **Importación escolar (`POST /importaciones/estudiantes/vista-previa`, `POST /importaciones/estudiantes/confirmar`):** exclusiva para `DECE_INCLUSION`. Soporta CSV y XLSX (vía `exceljs` en memoria) con la interfaz `MapeadorColumnas` desacoplada en `src/services/importacion-parser.ts` y edades alineadas con el contrato v1 de perfiles (`3–8` años). La vista previa informa errores por fila sin escribir datos, detecta cursos ambiguos (`CURSO_AMBIGUO`) y valida familias en lote (`app_valid_family_ids`); la confirmación es atómica e idempotente por institución con cabecera `Idempotency-Key` (colisiones concurrentes `23505` responden `409`).

### OH-77 · Consentimiento y recuperación de documentos

Antes de desplegar la API, ejecutar `npm run build` y `npm run migrate` con el propietario y `OHANA_APP_ROLE`. La migración `011_documentos_historial.sql` suma una política restrictiva a las de OH-43. Cada documento con `studentId` requiere un `HISTORIAL` vigente otorgado por la familia al DECE que opera, posterior a la última aceptación de `REGISTRO_ABC`. Los documentos institucionales sin estudiante conservan la autorización de OH-43.

- La carga y el listado por `studentId` devuelven `403` sin autorización. El listado general omite esas referencias. La descarga devuelve el mismo `404` que para un documento inexistente y vuelve a comprobar el permiso tras leer el binario.
- La carga verifica el permiso antes del `PUT`. Después bloquea la misma fila de `students` que el retiro familiar y consulta de nuevo el permiso en otra sentencia antes del `INSERT`. Un retiro confirmado durante la subida impide el alta y se espera el borrado en MinIO antes de responder.
- `pending_document_uploads` conserva solo la institución, una clave opaca y la fecha de reserva. El alta consume esa reserva de forma atómica. En caso de error se intenta el `DELETE` hasta tres veces. Si el borrado sigue indisponible, la API devuelve `503` y registra `MINIO_LIMPIEZA_PENDIENTE` sin identificadores. Cada carga autorizada recupera hasta una reserva de su institución con más de 15 minutos. Sin nuevas cargas se requiere seguimiento operativo de las reservas vencidas. El rol de MinIO necesita permiso de borrado.

## Arquitectura y decisiones

Los controladores validan los DTO con Zod. Los servicios resuelven autorización, versión del aviso, idempotencia y prioridad. Los puertos en `src/ports/output.ts` separan identidad, transacciones, perfiles, crisis y AlmacenamientoVideoPort. Sus adaptadores usan consultas parametrizadas con pg y un catálogo en memoria cargado desde disco al iniciar. PostgreSQL conserva la técnica del episodio. El adaptador reconstruye la referencia del MP4 desde el catálogo local. Al actualizar el catálogo conserva una entrada por técnica histórica. El esquema final carece de columnas de video, binarios, disparadores y procedimientos de negocio. La lectura de permisos y cada operación protegida comparten una transacción y un bloqueo sobre el perfil para coordinarse con el retiro.

El orden base es CIRCULO y luego HORIZONTE. Para v1 se eligió la media por técnica y perfil de SI (+2), PARCIAL (+1) y NO (−1). Sin valoraciones la prioridad es cero. Los episodios pendientes no cuentan. En empate prevalece el orden base. El cálculo se repite con los conteos persistidos en cada consulta. Las tres observaciones ABC se conservan sin inferir causas ni generar predicciones clínicas.

Los MP4 sintéticos originales duran ocho segundos, sin audio ni datos personales. Se generaron localmente con FFmpeg. No se necesitan FFmpeg, Gemini, MinIO, CDN ni claves de proveedor para ejecutar el servicio.

## [OH-31] · Estabilización del monolito modular, contratos `/api/v1` y revisión LOPDP

### Congelación de contratos y compatibilidad (CA-01)

- `contracts/baselines/openapi.v1-2.0.0.json` congela la línea base publicada (`v2.0.0`, commit `7033939`) con verificación SHA-256 en `test/validar-contrato.ts`, de forma independiente de `OPENAPI_BASE` y de `npm run openapi:export`.
- La verificación cubre los seis flujos críticos (**crisis, historial, consentimientos, migración/importación, chat y DIAC**), prefijo `/api/v1`, esquemas de seguridad Bearer, parámetros y errores uniformes `{ code, message, traceId }` con `Cache-Control: no-store`.
- `npm run test:contract` falla automáticamente ante eliminación de rutas, cambios de parámetros, alteración de respuestas/códigos de estado o modificación del prefijo `/api/v1`.

### Fronteras de contexto, puertos y migraciones (CA-02 y CA-04)

- Los servicios y controladores no importan `repositories/`, paquetes de infraestructura (`pg`, `exceljs`, `koffi`, `mespeak`) ni invocan `fetch` directamente.
- Nuevos contratos en `src/ports/output.ts`: `MotorConfigurado` (unifica `finalidad` y `timeoutMs` sobre `MotorAnalisisIAPort`), `MOTOR_LOCAL` (respaldo local desacoplado de Gemini), `ES_ERROR_BD` (clasificación de errores de BD en `ErroresHttp`) y `LEER_FILAS` (lectura CSV/XLSX trasladada a `src/repositories/importacion-parser.ts`).
- `PgDocumentos` y `PgImportaciones` traducen errores `DatabaseError` (`42501`, `23505`) a `ErrorDominio` en la capa de repositorio; `AnalisisService` y `CrisisService` dependen únicamente de puertos.
- Las 12 migraciones (`001_core.sql`–`012_audit_logs_arco.sql`) contienen exclusivamente DDL, `FORCE RLS`, índices y los 11 helpers `LANGUAGE sql STABLE` (`app_institution_id`, `app_user_id`, `app_role`, `app_session_hash`, `app_login_email`, `app_is_member`, `app_psychologist_consent`, `app_permiso_aula`, `app_valid_family_ids`, `app_arco_student_id`, `app_titular_arco`), con **0 triggers**, **0 procedimientos almacenados** y **0 bloques `plpgsql`/`DO $$`**.
- Pruebas automatizadas en `test/unit.test.ts` (`OH-31 CA-02` y `OH-31 CA-04`) verifican el respaldo local ante un adaptador externo caído (`503`/timeout), las fronteras por tabla de cada repositorio y la pureza de las migraciones.

### Matriz de revisión de seguridad LOPDP (CA-03 · 2 instituciones × 3 roles)

Verificada en E2E contra PostgreSQL real y dos instancias HTTP aisladas (`test/contrato.e2e.test.ts`, prueba `OH-31 CA-03`), con datos exclusivamente sintéticos:

| Rol (Institución A y B) | Permisos propios | Acceso cruzado (otra institución / rol) | Retiro inmediato (mismo JWT) | Supresión y auditoría | Errores uniformes |
| --- | --- | --- | --- | --- | --- |
| `FAMILIA` / `REPRESENTANTE` | `GET /ninos/{id}`, `POST /crisis`, `GET /historial`, `GET /consentimientos` (solo titular) | `403` en rutas de `DECE_INCLUSION`/`DOCENTE` y perfiles ajenos; `401` con JWT en la otra institución | Retirar `REGISTRO_ABC` oculta el perfil en `GET /ninos` y bloquea `GET /ninos/{id}` y `POST /crisis` (`403`); mantiene constancia y ayuda local (`/catalogo`, `/videos/*`) | Sin ruta pública `DELETE` en `OH-31` (`404 NO_ENCONTRADO`); flujo `audit_logs`/ARCO implementado en `OH-45` | `{ code, message, traceId }`, `Cache-Control: no-store`, `403` indistinguible de UUID inexistente |
| `DOCENTE` | Con `INTERVENCION`: `POST /crisis`, `GET /pautas`, `POST/GET /observaciones`, `POST /chat`, `GET /docentes/me/estudiantes` | `403` en `historial`, `reporte-basico`, `expedientes`, `diac`, `documentos`, `cursos` e importaciones; `401` con JWT en la otra institución | Retirar `INTERVENCION` bloquea crisis, pautas, observaciones y chat (`403`) con el mismo JWT | Sin acceso a notas clínicas ni a rutas `DELETE`; eventos auditados sin PII | `{ code, message, traceId }`, `Cache-Control: no-store`, cero trazas SQL ni PII |
| `DECE_INCLUSION` | Con `HISTORIAL` (+ `ANALISIS_LOCAL`): directorio, `historial`, `reporte-basico`, `expedientes` (sin notas), `analisis`, `diac`, `diac/validar`, documentos e importaciones | `403` en `POST /crisis`, `GET /ninos/{id}`, `GET /consentimientos`, `GET /pautas`; `404` en descarga de PDF ajeno; `401` con JWT en la otra institución | Retirar `ANALISIS_LOCAL` bloquea `analisis` y `diac` (`403`) manteniendo `historial`/`reporte-basico`; retirar `HISTORIAL` bloquea `historial`, `reporte-basico`, `expedientes`, documentos filtrados (`403`) y descarga (`404`) | Eventos `console.info` limitados a `{ evento: 'ANALISIS_LOCAL' \| 'DIAC', resultado }` sin alias, notas, correos ni SQL | `{ code, message, traceId }`, `Cache-Control: no-store`, cero trazas SQL ni PII |

> **Alcance respecto a `OH-45`:** En `OH-31` la verificación se realiza con datos sintéticos, sin publicar endpoints `DELETE`. El registro persistente en `audit_logs` y la supresión ARCO autorizada (`POST /api/v1/ninos/{id}/supresion-arco`) se incorporan en `OH-45`.

## [OH-45](https://arquitectura5.atlassian.net/browse/OH-45) · Flujo ABC sin Gemini, semillas, `audit_logs` y supresión ARCO

### Semillas ficticias de dos instituciones (`CA-01`)

- Desde `backend/`, tras ejecutar `npm run build` y `npm run migrate`, ejecuta `npm run seed` con `MIGRATION_DATABASE_URL` (cuenta propietaria) para cargar de forma **idempotente** dos instituciones ficticias (`Institución Semilla A` / `Ohana v1` e `Institución Semilla B`), cada una con cursos `INFANTIL` y `ADOLESCENTE`, cuentas sintéticas (`DECE_INCLUSION`, `DOCENTE`, `REPRESENTANTE`, `FAMILIA`, `PSICOLOGO` con dominio `@example.test`), asignaciones, dos estudiantes (perfil principal + perfil de control), expediente sintético, pauta autorizada y consentimientos vigentes.
- **Guardia de producción:** `seed.ts` rechaza ejecutarse cuando `NODE_ENV=production`, salvo que se configure explícitamente `OHANA_ALLOW_DEMO_SEED=true`.
- Con `IA_PROVIDER=local` (Gemini desconectado/deshabilitado), repetir una crisis ABC con las mismas entradas devuelve exactamente la misma alternativa local determinista y mantiene el registro ABC disponible.

### Auditoría sin contenido sensible (`CA-02`)

- La migración `012_audit_logs_arco.sql` crea la tabla **`audit_logs`** bajo **`FORCE RLS`** multi-institución y en modo *append-only* para el rol de la API (`SELECT` solo para `DECE_INCLUSION` de la institución e `INSERT` acotado).
- Solo almacena `id`, `institution_id`, `fecha`, `accion`, `resultado`, `referencia_auditoria`, `actor_id` y `rol`. No contiene columnas ni payloads de audio, documentos, notas clínicas, texto libre ni PII.
- El puerto `AuditoriaPort` (`PgAuditoria`) registra accesos autorizados, accesos rechazados (`401`/`403`, vinculando `referenciaAuditoria === traceId`), decisiones de consentimiento y resultados de supresión ARCO.
- **Resiliencia:** los controladores (`analisis`, `crisis`, `documentos`, `perfiles`) y `ArcoService` usan registro aislado (`registrarAuditoriaSeguro`) para que un fallo posterior de auditoría nunca convierta en `500` una operación ya confirmada. En `ErroresHttp`, un limitador ligero en memoria (`LimitadorAuditoriaError`, ventana de 1 s / máx. 60 escrituras / máx. 4 en vuelo) protege el pool ante picos de `401`/`403`.
- Consulta: `GET /api/v1/auditoria?limite=25&desde=0&referencia=<UUID>` (exclusivo de `DECE_INCLUSION`).

### Supresión ARCO autorizada (`CA-03`)

- `POST /api/v1/ninos/{id}/supresion-arco` con cuerpo `{"confirmacion":"SUPRIMIR"}` (exclusivo del titular `FAMILIA` o `REPRESENTANTE` dueño del perfil).
- La migración `012_audit_logs_arco.sql` agrega los helpers `LANGUAGE sql STABLE` (`app_arco_student_id` y `app_titular_arco`, sin `SECURITY DEFINER`, sin triggers ni procedimientos de negocio) y políticas RLS que habilitan el `DELETE` únicamente cuando `app.arco_student_id` coincide con el perfil del titular dentro de la transacción de supresión.
- Elimina en orden de dependencias los registros del perfil (`diac_validaciones`, `clinical_records`, `classroom_guidelines`, `observaciones_aula`, `registros_crisis_abc`, `private_documents`, `imported_students_map`, `consentimientos_lopdp` y `students`), elimina los objetos referenciados en MinIO mediante `AlmacenamientoDocumentoPort`, y registra `SUPRESION_ARCO` (`COMPLETADO` o `PARCIAL`) en `audit_logs` sin contenido sensible.
- **Limpieza recuperable en MinIO:** si falla `storage.eliminar(objectKey)` tras borrar la fila en `private_documents`, `ArcoService` encola el `objectKey` opaco en `pending_document_uploads` a través de la vista protegida `arco_pending_cleanups` (`FORCE RLS`, `security_barrier = true`, `check_option = cascaded`, sin ampliar permisos de `DECE_INCLUSION` sobre la tabla base) y registra `{ evento: 'ARCO_MINIO_LIMPIEZA_PENDIENTE', objectKey }` en `console.warn` como respaldo sin PII.
- Si se retiró previamente `REGISTRO_ABC` o `HISTORIAL`, el titular aún puede completar la supresión ARCO de su perfil. El perfil de control (en la misma institución y en la segunda institución) permanece intacto.

## Límites de esta entrega

La familia crea y administra sus perfiles. Las cuentas profesionales requieren aprovisionamiento por el operador autorizado. La acreditación profesional, representación legal y verificación del correo quedan pendientes para producción. La edad se registra en años cumplidos y la actualiza la familia. Se usa scrypt para las claves y se persiste solo la huella del token de sesión. El despliegue público requiere revisar controles operativos, límites de solicitudes, transporte seguro, conservación, borrado y canales de derechos. El aviso de ejemplo y los controles de privacidad no acreditan cumplimiento jurídico de la LOPDP.
