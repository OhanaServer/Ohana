# Portada de Ohana

Portada pública en React, TypeScript y Vite, basada en el prototipo de Figma del equipo. Incluye el Modo Calma y los botones A− y A+ de OH-14.

## Abrirla

1. Instala [Node.js](https://nodejs.org) (versión LTS) si no lo tienes.
2. Abre esta carpeta en Visual Studio Code.
3. En el menú Terminal, elige Nuevo terminal y escribe `npm install`.
4. Escribe `npm run dev` y abre la dirección que aparece, normalmente http://localhost:5173.

## Muestra de componentes

Con `npm run dev` encendido, abre http://localhost:5173/muestra.html. Usa datos ficticios y no entra en la versión final.

## Dónde está cada cosa

- `src/estilos/tokens.css`: colores, letra, espacios y Modo Calma.
- `src/estilos/portada.css`: diseño de la portada.
- `src/App.tsx`: rutas (`/` y `/entrada`), título de la pestaña, foco y pie.
- `src/Portada.tsx`: textos y secciones de la portada.
- `src/Entrada.tsx`: pantalla "¿Cómo entras hoy?". Su diseño está en `src/estilos/entrada.css`.
- `src/estilos/componentes.css`: diseño de los componentes para Login, DECE y Docente.
- `src/componentes/`: Modo Calma, A−/A+, íconos, campo de texto, estado, tarjeta de estudiante y barra inferior.

## Pendiente

- Cambiar las imágenes de `src/imagenes/` por las originales exportadas de Figma. Las actuales son recortes de pantalla.
- Usar el logo oficial.
- Conectar los botones con las otras pantallas (OH-15).
