import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../services/planillaEmpleadosService', () => ({
    PAGE_SIZE: 20,
    planillaEmpleadosService: { getEmpleados: vi.fn(), getIndicadores: vi.fn() },
}));

import { planillaEmpleadosService } from '../services/planillaEmpleadosService';
import { usePlanillaEmpleadosStore } from './planillaEmpleadosStore';

const getEmpleados = vi.mocked(planillaEmpleadosService.getEmpleados);

describe('planillaEmpleadosStore — filtro por defecto (R7a D6)', () => {
    beforeEach(() => {
        getEmpleados.mockReset();
        getEmpleados.mockResolvedValue({ data: [], total: 0 });
    });

    it('el estado inicial filtra por estado activo', () => {
        expect(usePlanillaEmpleadosStore.getInitialState().filters).toEqual({ estado: 'activo' });
    });

    it('fetchEmpleados sin filtros explicitos pide solo activos', async () => {
        await usePlanillaEmpleadosStore.getState().fetchEmpleados(1, '');
        expect(getEmpleados).toHaveBeenCalledWith(1, '', { estado: 'activo' }, 20);
    });

    it('filtros explicitos reemplazan al default y quedan guardados (persisten al volver del perfil)', async () => {
        const filtros = { estado: 'inactivo' as const, departamento: 'Ventas', catalogoDepartamentos: ['Ventas'] };
        await usePlanillaEmpleadosStore.getState().fetchEmpleados(1, 'ana', filtros);
        expect(getEmpleados).toHaveBeenCalledWith(1, 'ana', filtros, 20);
        expect(usePlanillaEmpleadosStore.getState().filters).toEqual(filtros);
        expect(usePlanillaEmpleadosStore.getState().searchQuery).toBe('ana');
    });

    it('"Todos" se expresa como estado undefined y se conserva en el store', async () => {
        await usePlanillaEmpleadosStore.getState().fetchEmpleados(1, '', { estado: undefined });
        expect(getEmpleados).toHaveBeenCalledWith(1, '', { estado: undefined }, 20);
        expect(usePlanillaEmpleadosStore.getState().filters.estado).toBeUndefined();
    });
});
