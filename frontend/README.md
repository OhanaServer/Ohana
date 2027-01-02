# Portada de Ohana

Portada pública en React, TypeScript y Vite, basada en el prototipo de Figma del equipo. Incluye el Modo Calma y los botones A− y A+ de OH-14.

## Abrirla

1. Instala [Node.js](https://nodejs.org) (versión LTS) si no lo tienes.
2. Abre esta carpeta en Visual Studio Code.
3. En el menú Terminal, elige Nuevo terminal y escribe `npm install`.
4. Escribe `npm run dev` y abre la dirección que aparece, normalmente http://localhost:5173.

## Muestra de componentes

Con `npm run dev` encendido, abre http://localhost:5173/muestra.html. Usa datos ficticios y no entra en la versión final.

## Inicio de sesión

La pantalla `/login` usa `POST /api/v1/auth/institucional` (contrato de OH-12). Con `npm run dev`, las llamadas van al backend en http://127.0.0.1:3000.

### Modo de prueba, sin backend

Escribe `npm run dev:prueba` y abre http://localhost:5173/login. Son cuentas ficticias y todas usan la clave `ejemplo-ficticio-123`:

| Correo | Abre |
| --- | --- |
| docente@example.test | `/docente` |
| inclusion@example.test | `/inclusion` |
| familia@example.test | `/familia` |

Para probar sin conexión, elige "Offline" en la pestaña Network de las herramientas del navegador. Este modo solo funciona en desarrollo: `npm run build` no incluye las cuentas.

La sesión se guarda solo en memoria. Al recargar la página hay que volver a entrar.

## Permisos y consentimiento (OH-30)

`/consentimiento` solo abre con la cuenta de familia. Los textos y la versión del aviso vienen de `GET /avisos`, y los niños de `GET /ninos`.

- **Niño nuevo:** Aceptar lo crea con `POST /ninos`. Rechazar no envía nada.
- **Retirar o volver a aceptar el permiso base:** `POST /consentimientos`.
- **Fecha de la decisión:** `POST /ninos` no la devuelve, así que se lee con `GET /consentimientos`.

En el modo de prueba los niños son ficticios (Sol y Mar) y los cambios duran hasta recargar la página. Para ver cada error, acepta el permiso de un niño nuevo con uno de estos alias:

| Alias | Imita |
| --- | --- |
| error datos | 400 |
| error sesion | 401 |
| error permiso | 403 |
| error aviso | 409, y el aviso cambia de versión |
| error servidor | 500 |

## Directorio de Inclusión (OH-16)

`/inclusion` solo abre con una cuenta de DECE / Inclusión. Muestra el alias y el grado de los estudiantes de Inicial a 7.º EGB (cursos `INFANTIL`), con datos de `GET /cursos` y `GET /estudiantes`. Para quitar el filtro, elige "Todos los grados".

En el modo de prueba, entra con `inclusion@example.test`. "Tercero EGB" está vacío, y "Octavo EGB" es `ADOLESCENTE` y no debe aparecer. Para ver cada error, inicia sesión con una de estas cuentas y la misma clave:

| Correo | Imita |
| --- | --- |
| error.sesion@example.test | 401: vuelve al inicio de sesión |
| error.permiso@example.test | 403 en toda la lista |
| error.grado@example.test | 403 al elegir un grado |
| error.servidor@example.test | 500 |

Para probar sin conexión, entra con `inclusion@example.test`, elige "Offline" en la pestaña Network y cambia de grado.

## Historial, reporte y DIAC (OH-19)

En `/inclusion`, elige "Ver historial" en la tarjeta de un estudiante. Las fechas y horas son siempre de Ecuador.

- **Historial:** se leen todas las páginas de `GET /ninos/{id}/historial`. Un episodio que se repite entre páginas se reconoce por su id.
- **Reporte en PDF:** usa la impresión del navegador, con "Guardar como PDF". Primero hay que abrir la vista previa: si está cerrada, Ctrl+P solo imprime un aviso. Desactiva "Encabezados y pies de página", porque podría agregar la dirección de la página. Solo se exporta si los episodios leídos coinciden con `GET /ninos/{id}/reporte-basico`. No usa la IA ni incluye el DIAC.
- **DIAC:** el borrador se corrige en pantalla y se aprueba con una confirmación. `VALIDADO_DECE`, la versión y la fecha salen solo de la respuesta del servidor. Cada envío crea otra versión, así que nunca se reintenta solo.
- **Permiso retirado:** con un 403 en el DIAC se borran el borrador y el DIAC validado, y se retiran el historial y el reporte hasta que `reporte-basico` confirme el permiso. Si esa comprobación falla, aparece "Reintentar".
- **Privacidad:** todo queda en memoria. Se borra al cambiar de estudiante, salir, recargar o cerrar sesión.

En el modo de prueba, entra con `inclusion@example.test`. Sol muestra el recorrido completo. Para ver los demás casos, abre el historial de estos estudiantes:

| Estudiante | Imita |
| --- | --- |
| Luna | 250 episodios, dos expedientes y un borrador preparado sin la IA externa |
| Mar | Historial vacío, y 422 al pedir el borrador |
| Río | 403: no hay acceso al historial |
| Nube | 500 al leer el historial |
| Lluvia | 500 en `reporte-basico`: se bloquea solo el PDF |
| Arena | Los conteos no coinciden: se bloquea solo el PDF |
| Estrella | No tiene expediente |
| Colibrí | 403 al pedir el borrador |
| Cometa | 502 al pedir el borrador |
| Bosque | 503 al pedir el borrador |

Para ver cada error al aprobar, prepara un borrador con Sol y escribe uno de estos textos en "Objetivo":

| Objetivo | Imita |
| --- | --- |
| error respuesta | Se guardó, pero no llegó la respuesta |
| error servidor | 500: tampoco se puede confirmar |
| error datos | 400 |
| error sesion | 401: vuelve al inicio de sesión |
| error permiso | 403: se borra el borrador |
| error expediente | 404 |

Para probar sin conexión, elige "Offline" en la pestaña Network antes de reintentar, pedir el borrador o aprobar.

## Informes externos (OH-41)

En `/inclusion`, elige "Agregar informe" en la tarjeta de un estudiante. Se puede agregar un PDF, fotos y un resumen escrito o dictado. Usa solo datos ficticios.

- **Guardado:** `POST /documentos`, un archivo a la vez. El PDF elegido va sin cambios. Las fotos y el resumen se unen en otro PDF, creado en el navegador. Antes de enviar hay que ver todas las páginas y confirmar el estudiante. Si una página no se puede mostrar, no se puede adjuntar.
- **Duplicados:** antes de enviar se busca cada archivo por su sha256 en `GET /documentos`. Si ya está, no se envía. Si no se puede consultar, no se envía nada.
- **Sin respuesta:** nada se reenvía solo. "Comprobar" vuelve a consultar esa lista. Solo si no aparece se puede enviar otra vez.
- **Límites del servidor:** no evita duplicados, no permite borrar y no guarda el nombre ni el tipo de informe.
- **Tamaño:** 5 MB por archivo y 5 fotos (`LIMITES`, en `src/informes/servicio.ts`). Si las fotos no caben, se reducen y se avisa. Subir un archivo espera hasta 120 segundos.
- **Permiso:** el backend no comprueba el permiso del historial al guardar, así que la pantalla lo consulta con `GET /ninos/{id}/expedientes` al abrir, antes de pedir la lista de documentos y antes de enviar cada archivo. Con 403 cierra el informe y borra todo. Si no se puede comprobar, no envía nada.
- **Voz:** `POST /ninos/{id}/voz?modo=libre`, hasta 8 segundos por dictado. Necesita Vosk en el backend y el permiso de la familia. Si solo falta el de voz, se puede escribir.
- **Privacidad:** el PDF, las fotos, el audio y el texto quedan solo en memoria. Se borran al descartar, guardar, salir, cambiar de estudiante o cerrar sesión. "Volver al directorio" pregunta antes de borrar.
- **Librerías:** `pdfjs-dist` muestra los PDF y `jspdf` crea el segundo. Se descargan al usarlas y no entran en la caché sin internet. El servidor real debe entregar los archivos `.mjs` como `text/javascript`.
- **Cámara y micrófono:** funcionan en `localhost` o con HTTPS. Para probar en un Android, conéctalo por USB y reenvía el puerto 5173 desde `chrome://inspect`.

En el modo de prueba todo es una simulación y no se guarda nada. Para ver cada error, agrega un informe a uno de estos estudiantes. Recarga la página para repetirlo:

| Estudiante | Imita |
| --- | --- |
| Colibrí | Se guarda, pero no llega la respuesta: "Comprobar" lo encuentra |
| Bosque | No llega ni se guarda: después de "Comprobar" se puede enviar otra vez |
| Cometa | Como Colibrí, pero la primera comprobación también falla |
| Estrella | Falla el segundo archivo: agrega un PDF y un resumen |
| Nube | 503 la primera vez que se guarda, y siempre al dictar |
| Duna | Sin permiso del historial: el informe no se abre |
| Faro | Pierde el permiso después del primer archivo: agrega un PDF y un resumen |
| Río | 403 al guardar, que cierra el informe, y 403 solo de voz al dictar |
| Luna | 400: archivo no aceptado |
| Mar | 413: archivo muy grande |

Para ver el permiso negado, bloquea la cámara o el micrófono en los ajustes del sitio. Para probar sin conexión, elige "Offline" en la pestaña Network antes de confirmar.

### Probar el guardado con MinIO

El `docker-compose.yml` no sirve para esto: su `api` es provisional y no abre el puerto de MinIO. Hace falta Docker, el cliente `mc` de MinIO y el backend con su base de datos (ver `backend/README.md`). Cambia las claves de ejemplo:

1. Inicia MinIO solo en tu equipo. La clave de cifrado sale de `openssl rand -base64 32`:

   ```
   docker run -d --name ohana-minio -p 127.0.0.1:9000:9000 -e MINIO_ROOT_USER=ohana_admin -e MINIO_ROOT_PASSWORD=CLAVE_ADMIN -e MINIO_KMS_SECRET_KEY=ohana-local-key:CLAVE_CIFRADO -e MINIO_KMS_AUTO_ENCRYPTION=on pgsty/silo:RELEASE.2026-12-16T00-00-00Z server /data
   ```

2. Guarda esto como `politica.json`, fuera del repositorio:

   ```json
   {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:CreateBucket","s3:ListBucket","s3:GetObject","s3:PutObject","s3:DeleteObject"],"Resource":["arn:aws:s3:::ohana-private-docs","arn:aws:s3:::ohana-private-docs/*"]}]}
   ```

3. Crea la cuenta de la API, que solo puede usar ese espacio:

   ```
   mc alias set ohana http://127.0.0.1:9000 ohana_admin CLAVE_ADMIN
   mc admin user add ohana ohana_docs_app CLAVE_API
   mc admin policy create ohana ohana-docs politica.json
   mc admin policy attach ohana ohana-docs --user ohana_docs_app
   ```

4. En la terminal del backend, define `MINIO_ENDPOINT=127.0.0.1`, `MINIO_PORT=9000`, `MINIO_USE_SSL=false`, `MINIO_BUCKET=ohana-private-docs`, `MINIO_ACCESS_KEY=ohana_docs_app` y `MINIO_SECRET_KEY=CLAVE_API`. Compila, aplica las migraciones e inicia la API. El espacio se crea con el primer archivo.
5. Escribe `npm run dev` y entra con una cuenta DECE / Inclusión. Para ver el 503, detén MinIO con `docker stop ohana-minio`.

## Importar estudiantes (OH-46)

En `/inclusion`, elige "Importar estudiantes". Acepta `.csv` y `.xlsx` de hasta 5 MB y 5000 filas. Las columnas son `claveExterna`, `alias`, `edad` y `cursoNombre`; `familiaId` es opcional. Usa alias, no nombres reales. En Excel, guarda el CSV como "CSV UTF-8".

- **Vista previa:** `POST /importaciones/estudiantes/vista-previa`. No guarda nada. El servidor no devuelve el contenido de las filas ni los números de las válidas. Las repetidas y las ya registradas ya están contadas dentro de las filas con error.
- **Importar:** `POST /importaciones/estudiantes/confirmar`. Se importa todo el archivo o nada, así que no puede haber filas con error.
- **Sin duplicados:** cada archivo elegido tiene su `Idempotency-Key`. Los reintentos envían la misma clave y los mismos bytes. Si la respuesta trae `reintento: true`, la cantidad importada está en `yaRegistrados`.
- **Sin respuesta o con un 5xx:** no se sabe si se importó. Nada se reintenta solo: hay que pulsar "Comprobar y reintentar".
- **409 o 422:** algo cambió después de la vista previa. Hay que pedir otra.
- **Cursos:** el servidor acepta también los de 8.º en adelante, pero el directorio solo muestra de Inicial a 7.º EGB.
- **Privacidad:** el archivo queda solo en memoria. Se borra al cancelar, terminar, salir o cerrar sesión. "Volver al directorio" pregunta antes solo si se está importando o no se sabe si se importó. "Cerrar sesión" y el botón Atrás del navegador no preguntan.

En el modo de prueba, entra con `inclusion@example.test` y usa estos archivos ficticios de `pruebas/importar/`. Lo importado aparece en el directorio hasta recargar la página:

| Archivo | Muestra |
| --- | --- |
| validos.csv | 3 estudiantes listos. Si lo eliges otra vez, ya están registrados |
| con-errores.csv | 1 fila lista y 3 con error, una de ellas con tres errores |
| muchos-errores.csv | 120 filas con error, de 50 en 50 |
| ya-registrados.csv | No hay nada nuevo que importar |
| solo-titulos.csv | No tiene estudiantes |
| sin-columnas.csv | 400: no se puede leer |
| sin-respuesta.csv | Se importa, pero no llega la respuesta: "Comprobar y reintentar" lo confirma |

**Los `.xlsx` usan una respuesta fija:** el modo de prueba no los lee. Cualquiera da los mismos tres estudiantes ficticios, que después de importarlos ya están registrados. Solo el backend real lee el contenido.

Para ver los demás casos, copia `validos.csv` y cambia su primera `claveExterna` por una de estas:

| Clave | Imita |
| --- | --- |
| PRUEBA-PREVIA-401, -403, -413 o -500 | Ese error en la vista previa |
| PRUEBA-PREVIA-RED | Sin conexión la primera vez |
| PRUEBA-IMPORTAR-400, -401, -403 o -413 | Ese error al importar |
| PRUEBA-ERROR-500 | Se importa, pero responde 500 |
| PRUEBA-SIN-GUARDAR | No llega ni se importa la primera vez |
| PRUEBA-YA-IMPORTADO | 409: otra persona los importó antes |
| PRUEBA-CURSO-BORRADO | 422: el curso ya no existe |

Para probar sin conexión, elige "Offline" en la pestaña Network antes de importar.

## Sin internet

Después de abrir Ohana una vez, siguen funcionando la portada, `/crisis`, el aviso educativo, Modo Calma y A−/A+. Iniciar sesión necesita conexión, y las respuestas de `/api` nunca se guardan.

Solo funciona en la versión compilada: `npm run build` y luego `npm run preview`. En un servidor real hace falta HTTPS. Cuando hay una versión nueva, se descarga al abrir la página y aparece la siguiente vez que se abre o se recarga.

## Dónde está cada cosa

- `src/estilos/tokens.css`: colores, letra, espacios y Modo Calma.
- `src/estilos/portada.css`: diseño de la portada.
- `src/App.tsx`: rutas, sesión, título de la pestaña, foco y pie.
- `src/Portada.tsx`: textos y secciones de la portada.
- `src/Entrada.tsx`: pantalla "¿Cómo entras hoy?". Su diseño está en `src/estilos/entrada.css`.
- `src/Login.tsx` y `src/Espacio.tsx`: inicio de sesión y página provisional de cada rol.
- `src/Paginas.tsx`: ayuda en crisis, recursos e historial.
- `src/Directorio.tsx`: estudiantes para DECE / Inclusión. Lee los datos con `src/api/directorio.ts`.
- `src/historial/`: historial ABC, reporte en PDF y DIAC de un estudiante. `prueba.ts` tiene sus datos ficticios. El diseño en pantalla e impreso está en `src/estilos/historial.css`.
- `src/informes/`: informes externos. `useEnvio.ts` guarda y comprueba, `crearPdf.ts` une las fotos y el resumen, y `prueba.ts` es la simulación. El diseño está en `src/estilos/informes.css`.
- `src/importar/`: importar estudiantes. `useImportacion.ts` guarda la clave y el archivo, y `prueba.ts` es la simulación. El diseño está en `src/estilos/importar.css`.
- `src/Consentimiento.tsx`: permisos sobre los datos. Lee el aviso con `src/api/consentimiento.ts`.
- `src/docente/Acompanamiento.tsx`: chat pedagógico y observaciones de aula, dentro de la ficha del estudiante. `useDictado.ts` maneja el micrófono y `public/captura-pcm.js` entrega el sonido a la página y lo corta a los 8 segundos. No se guarda audio.
- `src/api/pedir.ts`: base de todas las llamadas al backend. `src/api/sesion.ts`: inicio y cierre de sesión. `src/api/prueba.ts`: datos ficticios.
- `src/estilos/componentes.css`: diseño de los componentes para Login, DECE y Docente.
- `src/componentes/`: Modo Calma, A−/A+, íconos, campo de texto, estado, tarjeta de estudiante y barra inferior.

## Pendiente

- Cambiar las imágenes de `src/imagenes/` por las originales exportadas de Figma. Las actuales son recortes de pantalla.
- Usar el logo oficial.
- **El equipo de Inclusión debe validar el texto de `/crisis`** antes de usarlo con familias o docentes.
- **Backend:** `GET /ninos` no devuelve a los niños con el permiso base retirado. Al salir de `/consentimiento` o recargar, la familia ya no puede volver a aceptarlo. Falta una forma de listarlos (OH-30).
- Elegir a la persona de los permisos opcionales: la API no tiene una ruta para listar docentes ni DECE (OH-30).
- Validar los textos del aviso y las bases legales antes de producción (OH-30).
- **Backend:** no hay una ruta para volver a consultar un DIAC aprobado. Al recargar o salir, deja de verse (OH-19).
- **Backend:** guardar un documento no comprueba el permiso de la familia (OH-41).
- Registro, voz y videos de la ayuda en crisis (OH-20).
