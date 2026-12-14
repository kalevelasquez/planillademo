import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    calls: [] as Array<[string, unknown[]]>,
    result: { data: [] as unknown[], error: null as unknown, count: 0 as number | null },
    single: { data: { id: 'c1' } as unknown, error: null as unknown },
}));

vi.mock('../config/supabaseClient', () => {
    const builder: Record<string, unknown> = {};
    for (const m of ['select', 'or', 'eq', 'ilike', 'is', 'order', 'insert', 'update']) {
        builder[m] = (...args: unknown[]) => {
            mocks.calls.push([m, args]);
            return builder;
        };
    }
    builder.range = (...args: unknown[]) => {
        mocks.calls.push(['range', args]);
        return Promise.resolve(mocks.result);
    };
    builder.single = () => {
        mocks.calls.push(['single', []]);
        return Promise.resolve(mocks.single);
    };
    return { supabase: { from: () => builder } };
});

import { customerService, normalizeCustomerEmail, isValidCustomerEmail } from './customerService';

const callsOf = (m: string) => mocks.calls.filter(([name]) => name === m).map(([, a]) => a);

beforeEach(() => {
    mocks.calls.length = 0;
    mocks.result = { data: [], error: null, count: 0 };
    mocks.single = { data: { id: 'c1' }, error: null };
});

describe('customerService.getCustomers - hideGuests (E4.3)', () => {
    it('hideGuests:true excluye invitados con is("source", null)', async () => {
        await customerService.getCustomers(1, '', { hideGuests: true });
        expect(callsOf('is')).toContainEqual(['source', null]);
    });

    it.each([[{ hideGuests: false }], [{}], [undefined]])('sin hideGuests (%j) NO filtra por source', async (filters) => {
        await customerService.getCustomers(1, '', filters as never);
        expect(callsOf('is').some(([col]) => col === 'source')).toBe(false);
    });

    it('conserva el filtro de borrados y el resto de filtros junto con hideGuests', async () => {
        await customerService.getCustomers(1, 'ana', { hideGuests: true, status: 'activo', price_type: 'cliente' });
        expect(callsOf('is')).toContainEqual(['deleted_at', null]);
        expect(callsOf('eq')).toContainEqual(['status', 'activo']);
        expect(callsOf('eq')).toContainEqual(['price_type', 'cliente']);
        expect(callsOf('or')).toHaveLength(1);
    });

    it('el total paginado sale del count del servidor (que ya respeta el filtro)', async () => {
        mocks.result = { data: [{ id: 'c1' }], error: null, count: 41 };
        const res = await customerService.getCustomers(1, '', { hideGuests: true });
        expect(res.total).toBe(41);
        expect(res.data).toHaveLength(1);
        expect(callsOf('select')[0][1]).toEqual({ count: 'exact' });
    });

    it('propaga el error de supabase', async () => {
        mocks.result = { data: [], error: new Error('boom'), count: null };
        await expect(customerService.getCustomers(1, '', { hideGuests: true })).rejects.toThrow('boom');
    });
});

const BASE = { tenant_id: 't1', assigned_seller_id: null, business_name: 'Tienda', contact_name: null, phone: null, price_type: 'cliente' as const };

describe('normalizeCustomerEmail / isValidCustomerEmail (S3 - CAL Guardar email)', () => {
    it.each([
        [' Ana@X.com ', 'ana@x.com'],
        ['ANA@X.COM', 'ana@x.com'],
        ['bob@tienda.com.sv', 'bob@tienda.com.sv'],
    ])('normaliza %j -> %j (lower + trim)', (raw, expected) => {
        expect(normalizeCustomerEmail(raw)).toBe(expected);
    });

    it.each([[''], ['   '], [null], [undefined]])('vacio %j -> null', (raw) => {
        expect(normalizeCustomerEmail(raw as never)).toBeNull();
    });

    it.each([['ana@x.com', true], ['a@b.co', true], ['no-es-email', false], ['a@b', false], ['a b@c.com', false], ['@x.com', false]])(
        'formato %j valido=%s',
        (raw, ok) => {
            expect(isValidCustomerEmail(raw)).toBe(ok);
        },
    );
});

describe('customerService.createCustomer / updateCustomer - email (S3)', () => {
    it('create: " Ana@X.com " se almacena como "ana@x.com"', async () => {
        await customerService.createCustomer({ ...BASE, email: ' Ana@X.com ' });
        expect(callsOf('insert')[0][0]).toEqual([expect.objectContaining({ email: 'ana@x.com' })]);
    });

    it('create: email vacio se envia como null', async () => {
        await customerService.createCustomer({ ...BASE, email: '   ' });
        expect(callsOf('insert')[0][0]).toEqual([expect.objectContaining({ email: null })]);
    });

    it('create: formato invalido se rechaza SIN llamar a la base', async () => {
        await expect(customerService.createCustomer({ ...BASE, email: 'no-es-email' })).rejects.toMatchObject({ code: 'invalid_email' });
        expect(callsOf('insert')).toHaveLength(0);
    });

    it('create: sin campo email no lo inventa (queda ausente)', async () => {
        await customerService.createCustomer({ ...BASE });
        expect('email' in (callsOf('insert')[0][0] as Array<Record<string, unknown>>)[0]).toBe(false);
    });

    it('update: normaliza el email y lo incluye en el payload', async () => {
        await customerService.updateCustomer('c1', { email: ' Ana@X.com ' });
        expect(callsOf('update')[0][0]).toMatchObject({ email: 'ana@x.com' });
    });

    it('update: email vacio limpia el campo (null)', async () => {
        await customerService.updateCustomer('c1', { email: '' });
        expect(callsOf('update')[0][0]).toMatchObject({ email: null });
    });

    it('update: formato invalido se rechaza sin llamar a la base', async () => {
        await expect(customerService.updateCustomer('c1', { email: 'no-es-email' })).rejects.toMatchObject({ code: 'invalid_email' });
        expect(callsOf('update')).toHaveLength(0);
    });

    it('update: sin email en el DTO NO toca la columna (no pisa un email ya vinculado)', async () => {
        await customerService.updateCustomer('c1', { business_name: 'Nuevo' });
        expect('email' in (callsOf('update')[0][0] as Record<string, unknown>)).toBe(false);
    });
});
