import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/supabaseClient', () => ({
    supabase: { from: vi.fn(), rpc: vi.fn(), storage: { from: vi.fn() } },
}));

import { supabase } from '../config/supabaseClient';
import { planillaEmpleadosService } from './planillaEmpleadosService';
import { SIN_DEPARTAMENTO } from '../utils/departamentoFiltro';

type Call = [method: string, args: unknown[]];
type Result = { data: unknown; error: unknown; count?: number | null };

/** Cadena PostgREST falsa: registra cada llamada y al hacer `await` resuelve `resolve(calls)`. */
function stubQuery(resolve: (calls: Call[]) => Result) {
    const calls: Call[] = [];
    const builder: unknown = new Proxy({}, {
        get(_t, prop) {
            if (prop === 'then') {
                return (ok: (v: Result) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(resolve(calls)).then(ok, ko);
            }
            return (...args: unknown[]) => { calls.push([String(prop), args]); return builder; };
        },
    });
    vi.mocked(supabase.from).mockReturnValueOnce(builder as never);
    return calls;
}

const callsTo = (calls: Call[], method: string) => calls.filter(([m]) => m === method).map(([, args]) => args);

const CATALOGO = ['Bodega 4', 'Ventas'];

beforeEach(() => {
    vi.mocked(supabase.from).mockReset();
});

describe('getEmpleados — filtro de departamento (D5)', () => {
    const ok: Result = { data: [], error: null, count: 0 };

    it('departamento nombrado: eq("departamento", nombre) y ningun or', async () => {
        const calls = stubQuery(() => ok);
        await planillaEmpleadosService.getEmpleados(1, '', { estado: 'activo', departamento: 'Bodega 4', catalogoDepartamentos: CATALOGO });
        expect(callsTo(calls, 'eq')).toEqual([['estado', 'activo'], ['departamento', 'Bodega 4']]);
        expect(callsTo(calls, 'or')).toEqual([]);
    });

    it('Sin departamento: un or con is.null, eq. vacio y not.in del catalogo entre comillas', async () => {
        const calls = stubQuery(() => ok);
        await planillaEmpleadosService.getEmpleados(1, '', { departamento: SIN_DEPARTAMENTO, catalogoDepartamentos: CATALOGO });
        expect(callsTo(calls, 'or')).toEqual([
            ['departamento.is.null,departamento.eq.,departamento.not.in.("Bodega 4","Ventas")'],
        ]);
        expect(callsTo(calls, 'eq').filter(([col]) => col === 'departamento')).toEqual([]);
    });

    it('Sin departamento escapa comillas y comas del catalogo', async () => {
        const calls = stubQuery(() => ok);
        await planillaEmpleadosService.getEmpleados(1, '', { departamento: SIN_DEPARTAMENTO, catalogoDepartamentos: ['Ventas, Retail', 'Sala "A"'] });
        expect(callsTo(calls, 'or')).toEqual([
            ['departamento.is.null,departamento.eq.,departamento.not.in.("Ventas, Retail","Sala \\"A\\"")'],
        ]);
    });

    it('Sin departamento con catalogo vacio: todo empleado es "sin departamento", no se agrega ningun or', async () => {
        const calls = stubQuery(() => ok);
        await planillaEmpleadosService.getEmpleados(1, '', { departamento: SIN_DEPARTAMENTO, catalogoDepartamentos: [] });
        expect(callsTo(calls, 'or')).toEqual([]);
        expect(callsTo(calls, 'eq').filter(([col]) => col === 'departamento')).toEqual([]);
    });

    it('busqueda + Sin departamento: DOS llamadas or independientes (PostgREST las une con AND como parametros de nivel superior)', async () => {
        const calls = stubQuery(() => ok);
        await planillaEmpleadosService.getEmpleados(1, 'ana', { departamento: SIN_DEPARTAMENTO, catalogoDepartamentos: CATALOGO });
        const ors = callsTo(calls, 'or');
        expect(ors).toHaveLength(2);
        const term = '%ana%';
        expect(ors[0]).toEqual([`nombre_completo.ilike.${term},cargo.ilike.${term},departamento.ilike.${term},codigo.ilike.${term},codigo_empleado_manual.ilike.${term}`]);
        expect(ors[1]).toEqual(['departamento.is.null,departamento.eq.,departamento.not.in.("Bodega 4","Ventas")']);
    });

    it('sin filtro de departamento ni busqueda el comportamiento previo no cambia (estado, deleted_at, orden, rango)', async () => {
        const calls = stubQuery(() => ({ data: [{ id: 'e1' }], error: null, count: 41 }));
        const result = await planillaEmpleadosService.getEmpleados(2, '', { estado: 'inactivo' });
        expect(callsTo(calls, 'eq')).toEqual([['estado', 'inactivo']]);
        expect(callsTo(calls, 'is')).toEqual([['deleted_at', null]]);
        expect(callsTo(calls, 'range')).toEqual([[20, 39]]);
        expect(result).toEqual({ data: [{ id: 'e1' }], total: 41 });
    });
});

describe('getResumenLista (D2: una lectura para KPIs y chips)', () => {
    it('lee id, estado, departamento, fecha_ingreso de los no eliminados, ordenado y paginado de a 1000', async () => {
        const full = Array.from({ length: 1000 }, (_, i) => ({ id: `a${i}`, estado: 'activo', departamento: 'Ventas', fecha_ingreso: '2026-01-01' }));
        const tail = [{ id: 'b0', estado: 'inactivo', departamento: null, fecha_ingreso: '2026-02-01' }];
        const allCalls: Call[][] = [];
        for (const page of [full, tail]) {
            allCalls.push(stubQuery(() => ({ data: page, error: null })));
        }

        const rows = await planillaEmpleadosService.getResumenLista();

        expect(rows).toHaveLength(1001);
        expect(rows[1000]).toEqual(tail[0]);
        expect(callsTo(allCalls[0], 'select')).toEqual([['id, estado, departamento, fecha_ingreso']]);
        expect(callsTo(allCalls[0], 'is')).toEqual([['deleted_at', null]]);
        expect(callsTo(allCalls[0], 'order')).toEqual([['id', { ascending: true }]]);
        expect(callsTo(allCalls[0], 'range')).toEqual([[0, 999]]);
        expect(callsTo(allCalls[1], 'range')).toEqual([[1000, 1999]]);
    });

    it('un error de PostgREST se propaga (el hook lo muestra como "—", nunca como 0)', async () => {
        const boom = { message: 'rls' };
        stubQuery(() => ({ data: null, error: boom }));
        await expect(planillaEmpleadosService.getResumenLista()).rejects.toBe(boom);
    });
});
