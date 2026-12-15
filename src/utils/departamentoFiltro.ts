/**
 * Filtro por departamento de la lista de empleados (R7a, D4/D5). Vive en `utils` (y no junto a la
 * vista) porque el servicio lo necesita para armar la consulta y los servicios no importan de la UI.
 */

/** Valor del chip "Sin departamento": null, vacio o fuera del catalogo (coincidencia exacta). */
export const SIN_DEPARTAMENTO = '__sin_departamento__';

/** Nombre de catalogo al que pertenece `departamento`, o `SIN_DEPARTAMENTO`. Coincidencia exacta (D4). */
export function clasificarDepartamento(departamento: string | null | undefined, catalogo: readonly string[]): string {
    if (!departamento) return SIN_DEPARTAMENTO;
    return catalogo.includes(departamento) ? departamento : SIN_DEPARTAMENTO;
}

/** Lista `("a","b")` para `col.not.in.<lista>` en un filtro `or(...)` de PostgREST: cada valor entre
 * comillas dobles (admite comas y espacios), escapando `\` y `"`. */
export function pgrstInList(values: readonly string[]): string {
    const quoted = values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
    return `(${quoted.join(',')})`;
}
