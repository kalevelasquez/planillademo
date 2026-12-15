export interface IncidenciaTipo {
    /** Mismo id que la hoja del menu lateral; la ruta es `/planilla/<id>`. */
    id: string;
    path: string;
    /** Clave i18n de la etiqueta del menu lateral (`shell.nav.<id>`). */
    labelKey: string;
}

const tipo = (id: string): IncidenciaTipo => ({ id, path: `/planilla/${id}`, labelKey: `shell.nav.${id}` });

/** Los 9 tipos de incidencia, en el orden del grupo "Incidencias" del menu lateral (R7a, D8). */
export const INCIDENCIA_TIPOS: readonly IncidenciaTipo[] = [
    'horas-extras', 'viaticos', 'incapacidades', 'anticipos', 'descuentos',
    'vacaciones', 'permisos-empleados', 'bonificaciones', 'otros-ingresos',
].map(tipo);

/** Unico tipo que abre un modal (AnticipoModal con el empleado preseleccionado) en vez de navegar. */
export const INCIDENCIA_ANTICIPO_ID = 'anticipos';
