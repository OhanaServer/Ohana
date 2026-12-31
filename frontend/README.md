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
- `src/Consentimiento.tsx`: permisos sobre los datos. Lee el aviso con `src/api/consentimiento.ts`.
- `src/docente/Acompanamiento.tsx`: chat pedagógico y observaciones de aula, dentro de la ficha del estudiante. `useDictado.ts` maneja el micrófono y `public/captura-pcm.js` entrega el sonido a la página. No se guarda audio.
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
- Registro, voz y videos de la ayuda en crisis (OH-20).
