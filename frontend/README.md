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

## Informes externos (OH-41)

En `/inclusion`, elige "Agregar informe" en la tarjeta de un estudiante. Se puede agregar un PDF, fotos y un resumen escrito o grabado. Usa solo datos ficticios.

**Guardar (OH-43) y transcribir (OH-40) todavía no existen en el backend.** Fuera del modo de prueba, la pantalla lo dice y no deja adjuntar ni grabar. En el modo de prueba los dos pasos son simulados: no se guarda nada y la transcripción es siempre el mismo texto de ejemplo.

- **Privacidad:** el PDF, las fotos, el audio y el texto quedan solo en memoria. Se borran al descartar, confirmar, salir o cerrar sesión. La cámara se abre dentro de la página y no se usa el reconocimiento de voz del navegador.
- **Límites provisionales:** 10 MB por PDF, 5 fotos y 3 minutos de audio. Se cambian en `LIMITES`, en `src/informes/servicio.ts`.
- **Vista previa:** `pdfjs-dist` dibuja las páginas como imagen. Se descarga al elegir un PDF, no al abrir Ohana. El servidor real debe entregar los archivos `.mjs` como `text/javascript`.
- **Cámara y micrófono:** funcionan en `localhost` o con HTTPS. Para probar en un Android, conéctalo por USB y reenvía el puerto 5173 desde `chrome://inspect`.

Para ver cada error en el modo de prueba, escribe uno de estos textos como resumen y adjunta el informe:

| Resumen | Imita |
| --- | --- |
| error respuesta | Se envió, pero no llegó la respuesta |
| error sesion | Sesión vencida: vuelve al inicio de sesión |
| error permiso | La cuenta no puede agregar informes |
| error servidor | Fallo del servidor |

Para ver el permiso negado, bloquea la cámara o el micrófono en los ajustes del sitio. Para probar sin conexión, elige "Offline" en la pestaña Network antes de adjuntar o transcribir.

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
- `src/informes/`: informes externos. `servicio.ts` es la interfaz que conectarán OH-43 y OH-40, y `prueba.ts` su simulación. El diseño está en `src/estilos/informes.css`.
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
- Conectar el guardado (OH-43) y la transcripción (OH-40) de los informes externos. El servidor debe comprobar el permiso de la familia: el directorio no lo indica (OH-41).
- Registro, voz y videos de la ayuda en crisis (OH-20).
