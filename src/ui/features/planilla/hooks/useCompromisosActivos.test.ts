import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../../../../utils/logger', () => ({ Logger: { error: vi.fn() } }));
vi.mock('../../../../store/quincenasStore', () => ({ useQuincenasStore: vi.fn() }));
vi.mock('../../../../services/anticiposService', () => ({ anticiposService: { getActivosPorEmpleado: vi.fn() } }));
vi.mock('../../../../services/descuentosService', () => ({ descuentosService: { getActivosPorEmpleado: vi.fn() } }));
vi.mock('../../../../services/horasExtrasManualService', () => ({ horasExtrasManualService: { getPorEmpleadoYQuincena: vi.fn() } }));

import { useQuincenasStore } from '../../../../store/quincenasStore';
import { anticiposService, type Anticipo } from '../../../../services/anticiposService';
import { descuentosService, type Descuento } from '../../../../services/descuentosService';
import { horasExtrasManualService, type HorasExtrasManualRow } from '../../../../services/horasExtrasManualService';
import { useCompromisosActivos } from './useCompromisosActivos';

const getAnticipos = vi.mocked(anticiposService.getActivosPorEmpleado);
const getDescuentos = vi.mocked(descuentosService.getActivosPorEmpleado);
const getHoras = vi.mocked(horasExtrasManualService.getPorEmpleadoYQuincena);

// Quincena activa = en_proceso que contiene "hoy" (ver encontrarQuincenaActiva).
const hoy = new Date();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const quincenaActiva = {
    id: 'q1', estado: 'en_proceso', etiqueta_estandar: 'Q',
    fecha_inicio: iso(new Date(hoy.getTime() - 5 * 864e5)), fecha_fin: iso(new Date(hoy.getTime() + 5 * 864e5)),
};

const anticipo = { numero_vale: 'V-001', monto_total: 100, monto_pagado: 40 } as Anticipo;
const descuento = { codigo: 'D-002', monto_total: 200, monto_pagado: 50 } as Descuento;
const horas = { monto_total: 35.5 } as HorasExtrasManualRow;

const conQuincenas = (quincenas: unknown[]) =>
    vi.mocked(useQuincenasStore).mockReturnValue({ quincenas, fetchQuincenas: vi.fn() } as never);

beforeEach(() => {
    vi.clearAllMocks();
    getAnticipos.mockResolvedValue([]);
    getDescuentos.mockResolvedValue([]);
    getHoras.mockResolvedValue([]);
    conQuincenas([quincenaActiva]);
});

describe('useCompromisosActivos (D10)', () => {
    it('deshabilitado: no consulta nada y no hay compromisos', () => {
        const { result } = renderHook(() => useCompromisosActivos('e1', false));
        expect(getAnticipos).not.toHaveBeenCalled();
        expect(getDescuentos).not.toHaveBeenCalled();
        expect(getHoras).not.toHaveBeenCalled();
        expect(result.current.tieneCompromisos).toBe(false);
    });

    it('sin empleado: tampoco consulta', () => {
        renderHook(() => useCompromisosActivos(undefined, true));
        expect(getAnticipos).not.toHaveBeenCalled();
    });

    it('habilitado: trae anticipos, descuentos y horas extra de la quincena activa y arma la descripcion', async () => {
        getAnticipos.mockResolvedValue([anticipo]);
        getDescuentos.mockResolvedValue([descuento]);
        getHoras.mockResolvedValue([horas]);
        const { result } = renderHook(() => useCompromisosActivos('e1', true));

        await waitFor(() => expect(result.current.tieneCompromisos).toBe(true));

        expect(getHoras).toHaveBeenCalledWith('e1', 'q1');
        expect(result.current.anticipos).toHaveLength(1);
        expect(result.current.descripcion).toBe(
            'Anticipo V-001: $60.00 pendiente · Descuento D-002: $150.00 pendiente · '
            + 'Horas extra ya confirmadas de la quincena actual: $35.50 sin liquidar'
            + ' — esta alerta es informativa y no bloquea la liquidación',
        );
    });

    it('descuento sin monto total se describe como indefinido', async () => {
        getDescuentos.mockResolvedValue([{ codigo: 'D-9', monto_total: null, monto_pagado: 0 } as Descuento]);
        const { result } = renderHook(() => useCompromisosActivos('e1', true));
        await waitFor(() => expect(result.current.tieneCompromisos).toBe(true));
        expect(result.current.descripcion).toContain('Descuento D-9: indefinido');
    });

    it('sin quincena activa no consulta horas extra pero si anticipos y descuentos', async () => {
        conQuincenas([]);
        getAnticipos.mockResolvedValue([anticipo]);
        const { result } = renderHook(() => useCompromisosActivos('e1', true));
        await waitFor(() => expect(result.current.tieneCompromisos).toBe(true));
        expect(getHoras).not.toHaveBeenCalled();
        expect(result.current.horasExtras).toEqual([]);
    });

    it('una fuente que falla no tumba a las otras', async () => {
        getAnticipos.mockRejectedValue(new Error('boom'));
        getDescuentos.mockResolvedValue([descuento]);
        const { result } = renderHook(() => useCompromisosActivos('e1', true));
        await waitFor(() => expect(result.current.descuentos).toHaveLength(1));
        expect(result.current.anticipos).toEqual([]);
    });

    it('al deshabilitarse vuelve a vacio', async () => {
        getAnticipos.mockResolvedValue([anticipo]);
        const { result, rerender } = renderHook(({ on }) => useCompromisosActivos('e1', on), { initialProps: { on: true } });
        await waitFor(() => expect(result.current.tieneCompromisos).toBe(true));
        rerender({ on: false });
        expect(result.current.tieneCompromisos).toBe(false);
        expect(result.current.anticipos).toEqual([]);
    });
});
