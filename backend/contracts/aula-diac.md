# Integración de aula y DIAC · API v1

Guía para OH-18, OH-19, OH-41 y OH-42. Los ejemplos son ficticios. El [contrato OpenAPI](openapi.v1.json) define las propiedades requeridas y los errores por operación.

Usar `Authorization: Bearer <token>` en todas las llamadas. Sustituir `{id}` por el UUID v4 del estudiante activo. El docente obtiene el identificador en `GET /api/v1/docentes/me/estudiantes` y el DECE en `GET /api/v1/estudiantes`, en ambos casos en `estudiantes[].id`. La sesión determina la institución y la autoría. Descartar resultados tardíos al cambiar de estudiante. Enviar JSON con `Content-Type: application/json`, excepto en voz.

| Operación | Docente asignado con INTERVENCION | DECE_INCLUSION con HISTORIAL |
| --- | --- | --- |
| Dictado libre y observaciones | Sí | Sí |
| Dictado ABC y chat | Sí | Sin acceso |
| Identificadores de expedientes | Sin acceso | Sí |
| Borrador y validación DIAC | Sin acceso | Requieren además permiso de análisis vigente |

Los permisos deben corresponder al adulto y al estudiante de la petición y ser posteriores al consentimiento base vigente. El permiso de análisis debe ser posterior a la autorización de historial.

## Dictado libre · OH-41 y OH-42

### `POST /api/v1/ninos/{id}/voz?modo=libre`

Enviar el dictado del adulto como cuerpo binario `Content-Type: audio/pcm`. Se acepta PCM firmado de 16 bits little-endian, mono a 16 kHz, de 2 a 256000 bytes pares (8 s). Sin WAV, codificación de contenido, multipart, base64 ni envoltura JSON. El plazo incluye lectura y reconocimiento. Dividir dictados más largos en fragmentos de hasta 8 s y revisar el texto antes de guardarlo.

**HTTP 200**

```json
{
  "student_id": "00000000-0000-4000-8000-000000000001",
  "texto": "Pidió una pausa y luego retomó la actividad.",
  "editable": true,
  "registrado": false
}
```

El dictado devuelve texto editable. No guarda automáticamente resúmenes, observaciones, expedientes ni audio. Para OH-41 mantener el resumen en el formulario del DECE hasta la confirmación correspondiente. Para OH-42 guardar únicamente el texto revisado por el adulto en la ruta de observaciones. Si el permiso se retira durante el dictado, la API deniega la entrega.

### `POST /api/v1/ninos/{id}/voz` · OH-18

Sin parámetro de modo se conserva el dictado ABC del docente. Enviar los mismos bytes PCM con una frase estructurada como «ruido llanto pausa». La respuesta no crea un episodio. Mantener la alternativa de tres toques aunque falle la voz.

**HTTP 200**

```json
{
  "student_id": "00000000-0000-4000-8000-000000000001",
  "abc": {
    "antecedente": "RUIDO",
    "conducta": "LLANTO",
    "consecuencia": "PAUSA"
  },
  "requiereValidacionHumana": true,
  "registrado": false
}
```

## Observaciones de aula · OH-42

### `POST /api/v1/ninos/{id}/observaciones`

Enviar solo el texto revisado, de 1 a 2000 caracteres tras recortar los extremos. Evitar datos identificativos y contenido clínico. Un envío exitoso crea una observación nueva.

**Cuerpo**

```json
{
  "texto": "Pidió una pausa y luego retomó la actividad."
}
```

**HTTP 201**

```json
{
  "id": "00000000-0000-4000-8000-000000000010",
  "ninoId": "00000000-0000-4000-8000-000000000001",
  "autorId": "00000000-0000-4000-8000-000000000008",
  "texto": "Pidió una pausa y luego retomó la actividad.",
  "fecha": "2026-01-10T10:20:00.000Z"
}
```

### `GET /api/v1/ninos/{id}/observaciones?limite=25&desde=0`

Los parámetros son opcionales. `limite` admite 1 a 100 y `desde` un desplazamiento de 0 a 999999999. Se ordena por fecha descendente y luego por identificador descendente. Si no hay registros, la lista está vacía.

Sin cuerpo.

**HTTP 200**

```json
{
  "observaciones": [
    {
      "id": "00000000-0000-4000-8000-000000000010",
      "ninoId": "00000000-0000-4000-8000-000000000001",
      "autorId": "00000000-0000-4000-8000-000000000008",
      "texto": "Pidió una pausa y luego retomó la actividad.",
      "fecha": "2026-01-10T10:20:00.000Z"
    }
  ]
}
```

## Expediente, borrador y aprobación humana · OH-19

### 1. `GET /api/v1/ninos/{id}/expedientes`

Tomar `expedienteId` del elemento seleccionado. Con varios resultados, permitir elegir el expediente correspondiente. Si la lista está vacía, no hay expediente disponible para ese perfil. La consulta solo devuelve identificadores y no crea expedientes.

Sin cuerpo.

**HTTP 200**

```json
{
  "expedientes": [
    {
      "expedienteId": "00000000-0000-4000-8000-000000000009"
    }
  ]
}
```

### 2. `POST /api/v1/ninos/{id}/diac`

Usar el identificador seleccionado y grado 1, 2 o 3. El motor local requiere `ANALISIS_LOCAL` y Gemini requiere `ANALISIS_EXTERNO_IA`. Ante indisponibilidad externa, el respaldo exige autorización local independiente. El borrador se genera bajo demanda y no equivale a una aprobación.

**Cuerpo**

```json
{
  "expedienteId": "00000000-0000-4000-8000-000000000009",
  "grado": 2
}
```

**HTTP 200**

```json
{
  "estado": "PENDIENTE_VALIDACION_HUMANA",
  "requiereValidacionHumana": true,
  "exportable": false,
  "observaciones": [
    "En la mayoría de los registros recientes se señaló ruido antes del episodio."
  ],
  "sugerencias": [
    "Ofrecer un espacio con menos ruido y dejar que el niño decida si desea usarlo."
  ],
  "referencias": [
    {
      "tema": "LOEI",
      "fuente": "Ley Orgánica de Educación Intercultural, edición consultada de 2024, art. 47",
      "url": "https://educacion.gob.ec/wp-content/uploads/downloads/2024/01/Ley-organica-de-educacion-intercultural-LOEI-reformada.pdf#page=49",
      "revision": "Comprobar si el apoyo facilita la participación y reduce una barrera del entorno."
    },
    {
      "tema": "DIAC",
      "fuente": "Acuerdo MINEDUC-ME-2016-00122-A codificado, arts. 12 y 13",
      "url": "https://educacion.gob.ec/wp-content/uploads/downloads/2022/10/Acuerdo-No-MINEDUC-ME-2016-00122-A_Codificado.pdf#page=6",
      "revision": "Contrastar el ajuste con la planificación individual aplicable y la planificación del aula."
    },
    {
      "tema": "NEE",
      "fuente": "Acuerdo MINEDUC-MINEDUC-2023-00084-A, arts. 7 a 9",
      "url": "https://educacion.gob.ec/wp-content/uploads/downloads/2023/11/MINEDUC-MINEDUC-2023-00084-A.pdf#page=6",
      "revision": "Revisar la accesibilidad del material y del espacio con el equipo educativo."
    },
    {
      "tema": "SALUD_MENTAL",
      "fuente": "Ley Orgánica de Salud Mental, Registro Oficial 471 de 2024, p. 8",
      "url": "https://educacion.gob.ec/wp-content/uploads/downloads/2024/07/LEY-ORGANICA-SALUD-MENTAL.pdf#page=8",
      "revision": "Valorar el bienestar en el entorno educativo y mantener el alcance pedagógico."
    }
  ],
  "limites": [
    "Requiere validación humana antes de cualquier uso o exportación. Verificar vigencia y pertinencia de las referencias.",
    "Los registros no establecen causas ni permiten diagnosticar o prescribir tratamientos.",
    "Revisar la propuesta con el docente. Los registros pueden incluir situaciones fuera del aula."
  ],
  "grado": 2,
  "editable": true,
  "aprobado": false,
  "respaldoLocal": false,
  "campos": {
    "objetivo": "Mantener el objetivo del grupo y ofrecer distintas formas de participar.",
    "estrategia": "Presentar la tarea en pasos breves y modelar el primero.",
    "evaluacion": "Permitir una respuesta oral, visual o práctica con el mismo criterio de logro.",
    "apoyo": "Ofrecer un espacio con menos ruido y dejar que el niño decida si desea usarlo."
  },
  "expedienteId": "00000000-0000-4000-8000-000000000009"
}
```

### 3. `POST /api/v1/ninos/{id}/diac/validar`

El DECE revisa y edita los cuatro campos, de 1 a 2000 caracteres cada uno. Al confirmar, enviar solo el identificador, el grado, los campos y `aprobado: true`. Se requiere `HISTORIAL` y un permiso vigente de análisis local o externo. La validación no llama a ningún motor.

**Cuerpo**

```json
{
  "expedienteId": "00000000-0000-4000-8000-000000000009",
  "grado": 2,
  "campos": {
    "objetivo": "Mantener el objetivo del grupo y ofrecer distintas formas de participar.",
    "estrategia": "Presentar la tarea en pasos breves y modelar el primero.",
    "evaluacion": "Permitir una respuesta oral, visual o práctica con el mismo criterio de logro.",
    "apoyo": "Ofrecer un espacio con menos ruido y dejar que el niño decida si desea usarlo."
  },
  "aprobado": true
}
```

**HTTP 201**

```json
{
  "expedienteId": "00000000-0000-4000-8000-000000000009",
  "grado": 2,
  "campos": {
    "objetivo": "Mantener el objetivo del grupo y ofrecer distintas formas de participar.",
    "estrategia": "Presentar la tarea en pasos breves y modelar el primero.",
    "evaluacion": "Permitir una respuesta oral, visual o práctica con el mismo criterio de logro.",
    "apoyo": "Ofrecer un espacio con menos ruido y dejar que el niño decida si desea usarlo."
  },
  "estado": "VALIDADO_DECE",
  "version": 1,
  "validadoEn": "2026-01-10T10:30:00.000Z"
}
```

El servidor asigna la versión y la fecha UTC. Cada confirmación crea una versión independiente dentro del mismo expediente y estudiante. Deshabilitar el botón durante el envío y evitar el reintento automático si se pierde la respuesta.

## Chat pedagógico · OH-42

### `POST /api/v1/ninos/{id}/chat`

Solo `consulta`, de 1 a 500 caracteres. El chat se resuelve localmente, sin memoria entre peticiones. Una petición explícita de pauta puede usar únicamente pautas autorizadas del perfil activo. Una pregunta ajena al acompañamiento de aula pide aclaración incluso si existe una pauta de ruido.

**Llanto o frustración**

```json
{
  "consulta": "¿Qué hago si llora?"
}
```

**HTTP 200**

```json
{
  "student_id": "00000000-0000-4000-8000-000000000001",
  "respuesta": "Ante el llanto, la frustración o el bloqueo, haz una pausa. Ofrece ayuda con pocas palabras y deja tiempo para responder.",
  "requiereValidacionHumana": true
}
```

**Cambio de actividad**

```json
{
  "consulta": "cuando cambiamos de actividad"
}
```

**HTTP 200**

```json
{
  "student_id": "00000000-0000-4000-8000-000000000001",
  "respuesta": "Anticipar el cambio con una secuencia visual breve y comprobar si resulta comprensible.",
  "requiereValidacionHumana": true
}
```

**Consulta fuera del ámbito**

```json
{
  "consulta": "¿Cómo le enseño a sumar?"
}
```

**HTTP 200**

```json
{
  "student_id": "00000000-0000-4000-8000-000000000001",
  "respuesta": "¿Puedes precisar qué sucede en el aula y qué apoyo necesita el estudiante en ese momento?",
  "requiereValidacionHumana": true
}
```

## Errores

Ejemplo de HTTP 403, incluido el intento de un docente de validar el DIAC.

```json
{
  "code": "ACCESO_DENEGADO",
  "message": "No tienes permiso para esta operación.",
  "traceId": "00000000-0000-4000-8000-000000000005"
}
```

La misma estructura se utiliza para los demás errores. No mostrar trazas ni incluir audio o texto privado en los reportes de incidencias.

| HTTP | Código | Acción del cliente |
| --- | --- | --- |
| 400 | `ENTRADA_INVALIDA` | Revisar parámetros, tipos y campos adicionales. |
| 401 | `NO_AUTENTICADO` | Volver a iniciar sesión. |
| 403 | `ACCESO_DENEGADO` | Descartar los datos de ese perfil y revisar los permisos. |
| 404 | `NO_ENCONTRADO` | Revisar el expediente seleccionado en el perfil autorizado. |
| 413 | `CUERPO_EXCESIVO` | Reducir el cuerpo de la petición. |
| 422 | `CONTEXTO_NO_APTO` | Revisar el dictado o la evidencia ABC disponible para el borrador. |
| 500 | `ERROR_INTERNO` | Informar el traceId sin adjuntar datos privados. |
| 502 | `BORRADOR_RECHAZADO` | Descartar la respuesta inválida del motor. |
| 503 | `ANALISIS_NO_DISPONIBLE` | Conservar las opciones manuales si falla el motor. |
