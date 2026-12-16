import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    froms: [] as string[],
    calls: [] as Array<[string, unknown[]]>,
    result: { data: null as unknown, error: null as unknown },
}));

vi.mock('../config/supabaseClient', () => ({
    supabase: {
        from: (table: string) => {
            mocks.froms.push(table);
            const b: Record<string, unknown> = {};
            for (const m of ['select', 'eq', 'is']) {
                b[m] = (...args: unknown[]) => { mocks.calls.push([m, args]); return b; };
            }
            b.maybeSingle = () => { mocks.calls.push(['maybeSingle', []]); return Promise.resolve(mocks.result); };
            return b;
        },
    },
}));

import { customerService } from './customerService';

const ID = '3f2b8c1e-9d4a-4b6f-8a1c-2e5d7f9a0b3c';
const callsOf = (m: string) => mocks.calls.filter(([n]) => n === m).map(([, a]) => a);

beforeEach(() => {
    mocks.froms.length = 0;
    mocks.calls.length = 0;
    mocks.result = { data: null, error: null };
});

describe('customerService.getCustomerById (D3)', () => {
    it('consulta customers por id, excluye borrados, trae el vendedor y devuelve la ficha', async () => {
        const row = { id: ID, business_name: 'Tienda Ana', seller: { full_name: 'Vera' } };
        mocks.result = { data: row, error: null };
        const r = await customerService.getCustomerById(ID);
        expect(r).toEqual(row);
        expect(mocks.froms).toEqual(['customers']);
        expect(callsOf('select')).toEqual([['*, seller:user_profiles!customers_assigned_seller_id_fkey(full_name)']]);
        expect(callsOf('eq')).toEqual([['id', ID]]);
        expect(callsOf('is')).toEqual([['deleted_at', null]]);
        expect(callsOf('maybeSingle')).toHaveLength(1);
    });

    it('inexistente / borrada / fuera de alcance RLS (data null) -> null', async () => {
        mocks.result = { data: null, error: null };
        expect(await customerService.getCustomerById(ID)).toBeNull();
        expect(mocks.froms).toEqual(['customers']);
    });

    it('error de Supabase -> rechaza con ese error', async () => {
        const err = new Error('boom');
        mocks.result = { data: null, error: err };
        await expect(customerService.getCustomerById(ID)).rejects.toBe(err);
    });

    it('id mal formado -> null sin enviar ninguna consulta (evita 22P02)', async () => {
        expect(await customerService.getCustomerById('abc')).toBeNull();
        expect(await customerService.getCustomerById('')).toBeNull();
        expect(mocks.froms).toEqual([]);
    });
});
