// Helpers puros sin dependencias de Nest ni PostgreSQL para evitar ciclos de importación
// entre database.ts, importaciones.repository.ts e importacion-parser.ts.

// Elimina BOM, tildes (NFD) y espacios repetidos para comparar cursos sin sensibilidad a mayúsculas ni acentos.
// Nota: la normalización NFD también convierte `ñ` en `n`.
export function normalizarTextoComparacion(texto: string): string {
  return texto
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// Compacta guiones, guiones bajos y espacios para aceptar variantes como `clave_externa` o `Clave Externa`.
export function normalizarEncabezado(texto: string): string {
  return normalizarTextoComparacion(texto).replace(/[_\-\s]+/g, '');
}
