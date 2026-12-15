import type { AnticipoActivoResumen } from '../../../../services/anticiposService';

export interface AnticiposResumen {
    /** Σ(monto_total − monto_pagado) de los anticipos activos, en USD redondeado a centavos. */
    saldoTotal: number;
    /** Empleados distintos con al menos un anticipo activo. */
    empleados: number;
    /** Σ de `monto_cuota` de los anticipos activos de cada empleado. */
    cuotaPorEmpleado: Map<string, number>;
}

const aCentavos = (n: number): number => Math.round(n * 100) / 100;

/** KPI "Anticipos activos" y linea "Anticipo activo · cuota de $X" de cada fila (R7a, D3). */
export function resumirAnticipos(rows: readonly AnticipoActivoResumen[]): AnticiposResumen {
    let saldoCentavos = 0;
    const cuotaPorEmpleado = new Map<string, number>();

    for (const r of rows) {
        saldoCentavos += Math.round((r.monto_total - r.monto_pagado) * 100);
        cuotaPorEmpleado.set(r.empleado_id, aCentavos((cuotaPorEmpleado.get(r.empleado_id) ?? 0) + r.monto_cuota));
    }

    return { saldoTotal: saldoCentavos / 100, empleados: cuotaPorEmpleado.size, cuotaPorEmpleado };
}
