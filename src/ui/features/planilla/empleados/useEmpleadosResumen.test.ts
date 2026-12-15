import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

vi.mock('../../../../services/planillaEmpleadosService', () => ({
    planillaEmpleadosService: { getResumenLista: vi.fn() },
}));
vi.mock('../../../../services/anticiposService', () => ({
    anticiposService: { getActivosResumen: vi.fn() },
}));

import { planillaEmpleadosService, type EmpleadoResumenRow } from '../../../../services/planillaEmpleadosService';
import { anticiposService } from '../../../../services/anticiposService';
import { useEmpleadosResumen } from './useEmpleadosResumen';

const getResumenLista = vi.mocked(planillaEmpleadosService.getResumenLista);
const getActivosResumen = vi.mocked(anticiposService.getActivosResumen);

const CATALOGO = ['Bodega 4', 'Ventas'];
const NOW = new Date('2026-12-15T18:00:00Z');

const rows: EmpleadoResumenRow[] = [
    { id: 'e1', estado: 'activo', departamento: 'Bodega 4', fecha_ingreso: '2026-12-02' },
    { id: 'e2', estado: 'activo', departamento: 'Ventas', fecha_ingreso: '2020-01-01' },
    { id: 'e3', estado: 'inactivo', departamento: 'Ventas', fecha_ingreso: '2020-01-01' },
];
const anticipos = [
    { empleado_id: 'e1', monto_total: 200, monto_pagado: 50, monto_cuota: 50 },
    { empleado_id: 'e2', monto_total: 10, monto_pagado: 0, monto_cuota: 10 },
];

const setup = (estado?: 'activo' | 'inactivo' | 'liquidado') =>
    renderHook((props: { estado?: 'activo' | 'inactivo' | 'liquidado' }) =>
        useEmpleadosResumen({ catalogo: CATALOGO, estado: props.estado, now: NOW }), { initialProps: { estado } });

beforeEach(() => {
    getResumenLista.mockReset();
    getActivosResumen.mockReset();
});

describe('useEmpleadosResumen', () => {
    it('carga resumen y anticipos y deriva KPIs, chips y saldo', async () => {
        getResumenLista.mockResolvedValue(rows);
        getActivosResumen.mockResolvedValue(anticipos);
        const { result } = setup('activo');

        expect(result.current.isLoading).toBe(true);
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        expect(result.current.resumen).toMatchObject({ enPlanilla: 2, fueraDePlanilla: 1, nuevosMes: 1 });
        expect(result.current.resumen?.chips.todos).toBe(2);
        expect(result.current.anticipos?.saldoTotal).toBe(160);
        expect(result.current.anticipos?.empleados).toBe(2);
        expect(result.current.resumenError).toBe(false);
        expect(result.current.anticiposError).toBe(false);
    });

    it('cambiar el estado recalcula los chips sin volver a pedir datos', async () => {
        getResumenLista.mockResolvedValue(rows);
        getActivosResumen.mockResolvedValue(anticipos);
        const { result, rerender } = setup('activo');
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.resumen?.chips.todos).toBe(2);

        rerender({ estado: 'inactivo' });

        expect(result.current.resumen?.chips.todos).toBe(1);
        expect(result.current.resumen?.chips.porDepartamento['Ventas']).toBe(1);
        expect(getResumenLista).toHaveBeenCalledTimes(1);
        expect(getActivosResumen).toHaveBeenCalledTimes(1);
    });

    it('si falla el resumen: resumen null + error, y los anticipos siguen disponibles (errores independientes)', async () => {
        getResumenLista.mockRejectedValue(new Error('boom'));
        getActivosResumen.mockResolvedValue(anticipos);
        const { result } = setup('activo');
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        expect(result.current.resumen).toBeNull();
        expect(result.current.resumenError).toBe(true);
        expect(result.current.anticipos?.saldoTotal).toBe(160);
        expect(result.current.anticiposError).toBe(false);
    });

    it('si fallan los anticipos: anticipos null + error, y el resumen sigue disponible (PEL Advances fail)', async () => {
        getResumenLista.mockResolvedValue(rows);
        getActivosResumen.mockRejectedValue(new Error('boom'));
        const { result } = setup('activo');
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        expect(result.current.anticipos).toBeNull();
        expect(result.current.anticiposError).toBe(true);
        expect(result.current.resumen?.enPlanilla).toBe(2);
        expect(result.current.resumenError).toBe(false);
    });

    it('reload vuelve a pedir ambas fuentes y recupera tras un error', async () => {
        getResumenLista.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(rows);
        getActivosResumen.mockResolvedValue(anticipos);
        const { result } = setup('activo');
        await waitFor(() => expect(result.current.resumenError).toBe(true));

        act(() => { void result.current.reload(); });

        await waitFor(() => expect(result.current.resumen?.enPlanilla).toBe(2));
        expect(result.current.resumenError).toBe(false);
        expect(getResumenLista).toHaveBeenCalledTimes(2);
        expect(getActivosResumen).toHaveBeenCalledTimes(2);
    });

    it('guard de secuencia: una respuesta vieja que llega tarde no pisa a la mas reciente', async () => {
        let resolveViejo: (v: EmpleadoResumenRow[]) => void = () => {};
        const viejo = new Promise<EmpleadoResumenRow[]>((res) => { resolveViejo = res; });
        const nuevo: EmpleadoResumenRow[] = [{ id: 'n1', estado: 'activo', departamento: 'Ventas', fecha_ingreso: '2020-01-01' }];
        getResumenLista.mockReturnValueOnce(viejo).mockResolvedValueOnce(nuevo);
        getActivosResumen.mockResolvedValue(anticipos);
        const { result } = setup('activo');

        act(() => { void result.current.reload(); });
        await waitFor(() => expect(result.current.resumen?.enPlanilla).toBe(1));

        await act(async () => { resolveViejo(rows); await viejo; });

        expect(result.current.resumen?.enPlanilla).toBe(1);
    });
});
