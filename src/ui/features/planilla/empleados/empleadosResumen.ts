import type { EmpleadoFilters, EmpleadoResumenRow } from '../../../../services/planillaEmpleadosService';
import { clasificarDepartamento, SIN_DEPARTAMENTO } from '../../../../utils/departamentoFiltro';
import { svMonthBounds } from '../../../../utils/svTime';

export interface EmpleadosResumen {
    /** Empleados `activo` (KPI "En planilla"). */
    enPlanilla: number;
    /** Inactivos + liquidados (hint "N fuera de planilla"). */
    fueraDePlanilla: number;
    /** Con `fecha_ingreso` en el mes calendario actual de El Salvador (cualquier estado). */
    nuevosMes: number;
    /** Nombres de catalogo con al menos un empleado activo, por cantidad descendente (empate: orden del catalogo). */
    departamentosActivos: string[];
    /** Conteos de chips segun el filtro Estado (no la busqueda). `porDepartamento` trae todo el catalogo (puede haber 0). */
    chips: { todos: number; porDepartamento: Record<string, number>; sinDepartamento: number };
}

/**
 * KPIs y conteos de chips a partir de la lectura liviana `getResumenLista` (R7a, D2). Pura: `now`
 * inyectado. Los KPIs no dependen del filtro Estado; los chips si.
 */
export function buildEmpleadosResumen(
    rows: readonly EmpleadoResumenRow[],
    catalogo: readonly string[],
    now: Date,
    estado?: EmpleadoFilters['estado'],
): EmpleadosResumen {
    const { start, end } = svMonthBounds(now);

    let enPlanilla = 0;
    let nuevosMes = 0;
    const activosPorDepto = new Map<string, number>();
    const chipsPorDepto: Record<string, number> = Object.fromEntries(catalogo.map((n) => [n, 0]));
    let chipsTodos = 0;
    let chipsSin = 0;

    for (const r of rows) {
        const depto = clasificarDepartamento(r.departamento, catalogo);

        if (r.estado === 'activo') {
            enPlanilla += 1;
            if (depto !== SIN_DEPARTAMENTO) activosPorDepto.set(depto, (activosPorDepto.get(depto) ?? 0) + 1);
        }

        const ingreso = r.fecha_ingreso?.slice(0, 10);
        if (ingreso && ingreso >= start && ingreso <= end) nuevosMes += 1;

        if (!estado || r.estado === estado) {
            chipsTodos += 1;
            if (depto === SIN_DEPARTAMENTO) chipsSin += 1;
            else chipsPorDepto[depto] += 1;
        }
    }

    const departamentosActivos = catalogo
        .filter((n) => (activosPorDepto.get(n) ?? 0) > 0)
        .sort((x, y) => (activosPorDepto.get(y) ?? 0) - (activosPorDepto.get(x) ?? 0)); // sort estable: empate = orden de catalogo

    return {
        enPlanilla,
        fueraDePlanilla: rows.length - enPlanilla,
        nuevosMes,
        departamentosActivos,
        chips: { todos: chipsTodos, porDepartamento: chipsPorDepto, sinDepartamento: chipsSin },
    };
}
