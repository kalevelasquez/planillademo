import { describe, it, expect } from 'vitest';
import { buildEmpleadosResumen } from './empleadosResumen';
import type { EmpleadoResumenRow } from '../../../../services/planillaEmpleadosService';

const CATALOGO = ['Bodega 4', 'Ventas', 'Administración'];
// 2026-12-15 12:00 SV
const NOW = new Date('2026-12-15T18:00:00Z');

let seq = 0;
const row = (o: Partial<EmpleadoResumenRow> = {}): EmpleadoResumenRow => ({
    id: `e${++seq}`, estado: 'activo', departamento: 'Bodega 4', fecha_ingreso: '2020-01-01', ...o,
});

describe('buildEmpleadosResumen — KPIs de empleados', () => {
    const rows = [
        row({ departamento: 'Bodega 4' }),
        row({ departamento: 'Bodega 4' }),
        row({ departamento: 'Ventas' }),
        row({ estado: 'inactivo', departamento: 'Administración' }),
        row({ estado: 'liquidado', departamento: 'Ventas' }),
    ];

    it('enPlanilla cuenta solo activos y fueraDePlanilla inactivos + liquidados', () => {
        const r = buildEmpleadosResumen(rows, CATALOGO, NOW);
        expect(r.enPlanilla).toBe(3);
        expect(r.fueraDePlanilla).toBe(2);
    });

    it('todos activos: fueraDePlanilla es 0 (el hint pasa a "Todos activos")', () => {
        const r = buildEmpleadosResumen([row(), row({ departamento: 'Ventas' })], CATALOGO, NOW);
        expect(r.enPlanilla).toBe(2);
        expect(r.fueraDePlanilla).toBe(0);
    });

    it('sin filas: todo en cero y sin departamentos activos', () => {
        const r = buildEmpleadosResumen([], CATALOGO, NOW);
        expect(r).toMatchObject({ enPlanilla: 0, fueraDePlanilla: 0, nuevosMes: 0, departamentosActivos: [] });
        expect(r.chips.todos).toBe(0);
        expect(r.chips.sinDepartamento).toBe(0);
    });
});

describe('buildEmpleadosResumen — nuevos del mes en hora SV', () => {
    it('cuenta ingresos del mes calendario SV (2027-01-01T03:00Z sigue siendo 31 dic en SV)', () => {
        const now = new Date('2027-01-01T03:00:00Z');
        const r = buildEmpleadosResumen([
            row({ fecha_ingreso: '2026-12-31' }),
            row({ fecha_ingreso: '2026-12-01' }),
            row({ fecha_ingreso: '2026-11-30' }),
            row({ fecha_ingreso: '2027-01-01' }),
        ], CATALOGO, now);
        expect(r.nuevosMes).toBe(2);
    });

    it('tras medianoche SV el mes cambia: solo cuenta enero', () => {
        const now = new Date('2027-01-01T06:00:00Z');
        const r = buildEmpleadosResumen([row({ fecha_ingreso: '2026-12-31' }), row({ fecha_ingreso: '2027-01-01' })], CATALOGO, now);
        expect(r.nuevosMes).toBe(1);
    });

    it('un ingreso del mes cuenta aunque el empleado ya no este activo', () => {
        const r = buildEmpleadosResumen([row({ estado: 'liquidado', fecha_ingreso: '2026-12-02' })], CATALOGO, NOW);
        expect(r.nuevosMes).toBe(1);
    });
});

describe('buildEmpleadosResumen — departamentos activos', () => {
    it('lista nombres de catalogo con >=1 activo, ordenados por cantidad descendente', () => {
        const r = buildEmpleadosResumen([
            row({ departamento: 'Ventas' }),
            row({ departamento: 'Bodega 4' }), row({ departamento: 'Bodega 4' }), row({ departamento: 'Bodega 4' }),
            row({ departamento: 'Administración', estado: 'inactivo' }),
        ], CATALOGO, NOW);
        expect(r.departamentosActivos).toEqual(['Bodega 4', 'Ventas']);
    });

    it('empates se resuelven por el orden del catalogo', () => {
        const r = buildEmpleadosResumen([row({ departamento: 'Ventas' }), row({ departamento: 'Bodega 4' })], CATALOGO, NOW);
        expect(r.departamentosActivos).toEqual(['Bodega 4', 'Ventas']);
    });

    it('un departamento fuera del catalogo (Contabilidad) no es departamento activo', () => {
        const r = buildEmpleadosResumen([row({ departamento: 'Contabilidad' }), row({ departamento: null })], CATALOGO, NOW);
        expect(r.departamentosActivos).toEqual([]);
    });
});

describe('buildEmpleadosResumen — conteos de chips segun Estado', () => {
    const rows = [
        row({ departamento: 'Bodega 4' }),
        row({ departamento: 'Bodega 4', estado: 'inactivo' }),
        row({ departamento: 'Ventas', estado: 'liquidado' }),
        row({ departamento: 'Contabilidad' }),
        row({ departamento: null }),
        row({ departamento: '', estado: 'inactivo' }),
    ];

    it('estado activo: solo cuenta activos; desconocido, null y vacio caen en Sin departamento', () => {
        const { chips } = buildEmpleadosResumen(rows, CATALOGO, NOW, 'activo');
        expect(chips.todos).toBe(3);
        expect(chips.porDepartamento['Bodega 4']).toBe(1);
        expect(chips.porDepartamento['Ventas']).toBe(0);
        expect(chips.sinDepartamento).toBe(2);
    });

    it('estado inactivo: cambia los conteos (incluye el departamento vacio como Sin)', () => {
        const { chips } = buildEmpleadosResumen(rows, CATALOGO, NOW, 'inactivo');
        expect(chips.todos).toBe(2);
        expect(chips.porDepartamento['Bodega 4']).toBe(1);
        expect(chips.sinDepartamento).toBe(1);
    });

    it('estado liquidado', () => {
        const { chips } = buildEmpleadosResumen(rows, CATALOGO, NOW, 'liquidado');
        expect(chips.todos).toBe(1);
        expect(chips.porDepartamento['Ventas']).toBe(1);
        expect(chips.sinDepartamento).toBe(0);
    });

    it('sin estado (Todos): cuenta las 6 filas', () => {
        const { chips } = buildEmpleadosResumen(rows, CATALOGO, NOW, undefined);
        expect(chips.todos).toBe(6);
        expect(chips.porDepartamento['Bodega 4']).toBe(2);
        expect(chips.porDepartamento['Ventas']).toBe(1);
        expect(chips.sinDepartamento).toBe(3);
    });

    it('todos = suma de departamentos + sin departamento', () => {
        const { chips } = buildEmpleadosResumen(rows, CATALOGO, NOW);
        const suma = Object.values(chips.porDepartamento).reduce((a, b) => a + b, 0) + chips.sinDepartamento;
        expect(chips.todos).toBe(6);
        expect(suma).toBe(chips.todos);
    });

    it('los KPIs no dependen del filtro Estado (soft-deleted ya viene excluido por el servicio)', () => {
        const a = buildEmpleadosResumen(rows, CATALOGO, NOW, 'activo');
        const b = buildEmpleadosResumen(rows, CATALOGO, NOW, 'liquidado');
        expect(a.enPlanilla).toBe(b.enPlanilla);
        expect(a.fueraDePlanilla).toBe(b.fueraDePlanilla);
        expect(a.enPlanilla).toBe(3);
    });
});
