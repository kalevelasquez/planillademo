import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/supabaseClient', () => ({
    supabase: { from: vi.fn(), rpc: vi.fn() },
}));

import { supabase } from '../config/supabaseClient';
import { anticiposService } from './anticiposService';

type Call = [method: string, args: unknown[]];
type Result = { data: unknown; error: unknown };

/** Cadena PostgREST falsa: registra cada llamada y al hacer `await` resuelve `result`. */
function stubQuery(result: Result) {
    const calls: Call[] = [];
    const builder: unknown = new Proxy({}, {
        get(_t, prop) {
            if (prop === 'then') {
                return (ok: (v: Result) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(result).then(ok, ko);
            }
            return (...args: unknown[]) => { calls.push([String(prop), args]); return builder; };
        },
    });
    vi.mocked(supabase.from).mockReturnValueOnce(builder as never);
    return calls;
}

const callsTo = (calls: Call[], method: string) => calls.filter(([m]) => m === method).map(([, args]) => args);

beforeEach(() => {
    vi.mocked(supabase.from).mockReset();
});

describe('getActivosResumen (D3)', () => {
    it('lee solo las columnas del saldo de los anticipos activos, ordenado y paginado', async () => {
        const row = { empleado_id: 'e1', monto_total: 200, monto_pagado: 50, monto_cuota: 25 };
        const calls = stubQuery({ data: [row], error: null });

        const rows = await anticiposService.getActivosResumen();

        expect(rows).toEqual([row]);
        expect(vi.mocked(supabase.from)).toHaveBeenCalledWith('planilla_anticipos');
        expect(callsTo(calls, 'select')).toEqual([['empleado_id, monto_total, monto_pagado, monto_cuota']]);
        expect(callsTo(calls, 'eq')).toEqual([['estado', 'activo']]);
        expect(callsTo(calls, 'order')).toEqual([['id', { ascending: true }]]);
        expect(callsTo(calls, 'range')).toEqual([[0, 999]]);
    });

    it('con mas de 1000 anticipos activos pide la segunda pagina y concatena', async () => {
        const full = Array.from({ length: 1000 }, (_, i) => ({ empleado_id: `e${i}`, monto_total: 10, monto_pagado: 0, monto_cuota: 5 }));
        const tail = [{ empleado_id: 'ultimo', monto_total: 10, monto_pagado: 0, monto_cuota: 5 }];
        stubQuery({ data: full, error: null });
        const second = stubQuery({ data: tail, error: null });

        const rows = await anticiposService.getActivosResumen();

        expect(rows).toHaveLength(1001);
        expect(rows[1000].empleado_id).toBe('ultimo');
        expect(callsTo(second, 'range')).toEqual([[1000, 1999]]);
    });

    it('un error se propaga (la UI muestra "—" en el KPI, no 0)', async () => {
        const boom = { message: 'rls' };
        stubQuery({ data: null, error: boom });
        await expect(anticiposService.getActivosResumen()).rejects.toBe(boom);
    });
});
