# Ohana · API v1.0.0

Backend de [OH-2](https://arquitectura5.atlassian.net/browse/OH-2) para acompañamiento educativo. El primer recorrido funciona con NestJS, PostgreSQL y dos recursos locales. Usa exclusivamente datos ficticios para las pruebas.

## Verificación desde un clon limpio

Se necesita Node.js 22.14 o superior y PostgreSQL con sus binarios de servidor. En Windows se buscan las versiones 18 a 14 en Program Files. En otros entornos configura `PG_BIN` o agrega los binarios al PATH. Ejecuta desde la raíz del repositorio.

```powershell
Set-Location backend
npm ci --ignore-scripts
npm run lint
npm run build
npm test
```

`npm test` compila y ejecuta ambas suites. Para separarlas usa `npm run test:unit` y `npm run test:e2e`. Las pruebas crean un clúster temporal con contraseña aleatoria y escucha local. Aplican dos veces la migración, inician Nest en otro proceso y cambian de proceso sobre el mismo PostgreSQL. Al finalizar detienen el clúster y eliminan su directorio. `initdb` requiere un usuario del sistema sin privilegios de root.

Como alternativa, define `TEST_DATABASE_URL` con una conexión PostgreSQL de pruebas que permita crear esquemas. La suite crea y elimina su propio esquema aleatorio. Nunca usa el valor de `DATABASE_URL` de la aplicación para las pruebas.

## Ejecución local

Prepara una base PostgreSQL vacía y configura `DATABASE_URL` en el entorno de la terminal. En PowerShell puedes usar `$env:DATABASE_URL = Read-Host 'Conexión PostgreSQL' -MaskInput` con una URL de la forma `postgresql://usuario:clave@127.0.0.1:5432/ohana`. Evita credenciales en archivos versionados. Desde `backend/`, después de compilar, ejecuta

```powershell
npm run migrate
npm start
```

La migración es explícita, transaccional y repetible. Mantén `migrations/` y `assets/` junto a `dist/`. La API escucha en 127.0.0.1, con puerto 3000 o el definido en `PORT`. El [contrato OpenAPI 3.1](http://127.0.0.1:3000/api/v1/openapi.json) está disponible durante la ejecución. La ayuda pública y los MP4 no requieren sesión ni acceso a PostgreSQL durante la consulta.

## Contrato de integración

Todas las rutas parten de `/api/v1`. Envía JSON con las propiedades indicadas, sin campos extra. En las rutas protegidas usa `Authorization: Bearer <token>`. Los identificadores son UUID v4. Las respuestas de error tienen exclusivamente `code`, `message` y `traceId`.

| Operación | Acceso y resultado |
| --- | --- |
| GET /avisos | Texto vigente, alcance, finalidades, acceso y retiro |
| POST /auth/registro | Correo, clave de 12 a 128 caracteres y rol. Devuelve id y rol |
| POST /auth/login · POST /auth/logout | Correo y clave. El token opaco dura ocho horas. El cierre invalida esa sesión |
| POST /ninos | FAMILIA crea un perfil con alias, edad entera de 3 a 8 y aceptación de REGISTRO_ABC |
| GET /ninos | FAMILIA recupera sus perfiles con consentimiento vigente |
| GET, PUT /ninos/{id} | La familia titular consulta o actualiza alias y edad |
| GET /consentimientos?perfilId={id} | Historial de decisiones para la familia titular, incluso después del retiro |
| POST /consentimientos | La familia titular registra ACEPTAR, RECHAZAR o RETIRAR por destinatario y finalidad |
| GET /catalogo · GET /videos/{clave} | Ayuda pública y MP4 locales, con rangos de bytes |
| GET /ninos/{id}/catalogo | Orden personalizado para quien puede intervenir |
| POST /crisis | Registra las tres selecciones y devuelve episodioId, tecnica, video, guia y aviso |
| PUT /ninos/{id}/crisis/{episodioId}/valoracion | El autor con acceso vigente cierra el episodio con SI, PARCIAL o NO. Repetir el valor es idempotente |
| GET /ninos/{id}/historial | Titular o PSICOLOGO con permiso HISTORIAL. Orden descendente, desde=0 y limite=25 por defecto, máximo 100 |

La sesión identifica al adulto. El rol por sí solo no otorga acceso a perfiles ajenos. INTERVENCION permite a un DOCENTE o PSICOLOGO asignado registrar y valorar episodios propios. HISTORIAL solo se delega a PSICOLOGO. El registro base se refiere al titular. Su retiro suspende el uso del perfil. Una nueva aceptación requiere volver a otorgar las delegaciones. La consulta de decisiones sigue disponible para gestionar el consentimiento. El sistema conserva las decisiones y los registros previos.

Los errores distinguen entrada inválida (400), autenticación (401), permisos (403), recurso ausente dentro de un perfil permitido (404) y conflicto (409). Un perfil inexistente produce el mismo 403 que uno ajeno. No se exponen alias, identificadores solicitados, contenido del episodio ni errores SQL en las denegaciones.

### Ejemplos sintéticos

Lee primero GET /avisos. Usa su versión en los consentimientos. Registra un adulto y reutiliza solo correo y clave para iniciar sesión.

```json
{"correo":"familia@example.test","clave":"ejemplo-ficticio-123","rol":"FAMILIA"}
```

Crea el perfil y sustituye los UUID ilustrativos por los recibidos en cada operación.

```json
{"alias":"Sol","edad":5,"consentimiento":{"version":"1.0.0","decision":"ACEPTAR"}}
```

Para delegar el historial a una cuenta de psicología, envía a POST /consentimientos

```json
{"perfilId":"00000000-0000-4000-8000-000000000001","destinatarioId":"00000000-0000-4000-8000-000000000002","version":"1.0.0","finalidad":"HISTORIAL","decision":"ACEPTAR"}
```

En POST /crisis, el encabezado opcional `Idempotency-Key` acepta un UUID v4. Usa la misma clave al reenviar el mismo episodio. La misma clave con otras selecciones en el mismo perfil y autor genera 409.

```json
{"perfilId":"00000000-0000-4000-8000-000000000001","antecedente":"RUIDO","conducta":"LLANTO","consecuencia":"PAUSA"}
```

Usa la ruta relativa de `video` para recuperar el MP4. La guía está dirigida al adulto. Para valorar envía al PUT del episodio

```json
{"efectividad":"NO"}
```

## Arquitectura y decisiones

Los controladores validan los DTO con Zod. Los servicios resuelven autorización, versión del aviso, idempotencia y prioridad. Los puertos en `src/ports/output.ts` separan identidad, transacciones, perfiles, crisis y AlmacenamientoVideoPort. Sus adaptadores usan consultas parametrizadas con pg y un catálogo en memoria cargado desde disco al iniciar. PostgreSQL conserva claves de video, sin binarios, disparadores ni procedimientos de negocio. La lectura de permisos y cada operación protegida comparten una transacción y un bloqueo sobre el perfil para coordinarse con el retiro.

El orden base es CIRCULO y luego HORIZONTE. Para v1 se eligió la media por técnica y perfil de SI (+2), PARCIAL (+1) y NO (−1). Sin valoraciones la prioridad es cero. Los episodios pendientes no cuentan. En empate prevalece el orden base. El cálculo se repite con los conteos persistidos en cada consulta. Las tres observaciones ABC se conservan sin inferir causas ni generar predicciones clínicas.

Los MP4 sintéticos originales duran ocho segundos, sin audio ni datos personales. Se generaron localmente con FFmpeg. No se necesitan FFmpeg, Gemini, MinIO, CDN ni claves de proveedor para ejecutar el servicio.

## Límites de esta entrega

Las cuentas declaran su rol y la familia crea y administra sus perfiles. La acreditación profesional, representación legal y verificación del correo quedan pendientes para producción. La edad se registra en años cumplidos y la actualiza la familia. Se usa scrypt para las claves y se persiste solo la huella del token de sesión. El despliegue público requiere revisar controles operativos, límites de solicitudes, transporte seguro, conservación, borrado y canales de derechos. El aviso de ejemplo y los controles de privacidad no acreditan cumplimiento jurídico de la LOPDP.
