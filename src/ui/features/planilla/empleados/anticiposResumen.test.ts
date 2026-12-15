import { describe, it, expect } from 'vitest';
import { resumirAnticipos } from './anticiposResumen';

const a = (empleado_id: string, monto_total: number, monto_pagado: number, monto_cuota: number) => ({ empleado_id, monto_total, monto_pagado, monto_cuota });

describe('resumirAnticipos', () => {
    it('escenario del spec: 200/50 pagado (A) y 10/0 (B) = $160 y 2 empleados', () => {
        const r = resumirAnticipos([a('A', 200, 50, 50), a('B', 10, 0, 10)]);
        expect(r.saldoTotal).toBe(160);
        expect(r.empleados).toBe(2);
    });

    it('varios anticipos del mismo empleado: la cuota suma y cuenta un solo empleado', () => {
        const r = resumirAnticipos([a('A', 200, 0, 50), a('A', 100, 40, 20), a('B', 30, 0, 15)]);
        expect(r.cuotaPorEmpleado.get('A')).toBe(70);
        expect(r.cuotaPorEmpleado.get('B')).toBe(15);
        expect(r.empleados).toBe(2);
        expect(r.saldoTotal).toBe(290);
    });

    it('evita errores de punto flotante (suma a centavos)', () => {
        const r = resumirAnticipos([a('A', 0.3, 0.1, 0.1), a('B', 0.3, 0.1, 0.1)]);
        expect(r.saldoTotal).toBe(0.4);
    });

    it('empleado sin anticipo activo no aparece en el mapa', () => {
        const r = resumirAnticipos([a('A', 100, 0, 10)]);
        expect(r.cuotaPorEmpleado.has('Z')).toBe(false);
        expect(r.cuotaPorEmpleado.size).toBe(1);
    });

    it('sin anticipos activos: saldo 0, 0 empleados y mapa vacio', () => {
        const r = resumirAnticipos([]);
        expect(r.saldoTotal).toBe(0);
        expect(r.empleados).toBe(0);
        expect(r.cuotaPorEmpleado.size).toBe(0);
    });
});
