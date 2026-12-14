import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../config/supabaseClient', () => ({ supabase: { rpc: mocks.rpc, from: vi.fn() } }));

import { customerService, CustomerLinkError, linkErrorKey } from './customerService';

beforeEach(() => mocks.rpc.mockReset());

describe('customerService.previewLink (S4)', () => {
    it('llama admin_preview_customer_link con (cliente, email) y mapea a camelCase', async () => {
        mocks.rpc.mockResolvedValue({
            data: [{ account_found: true, account_confirmed: true, account_is_staff: false, account_already_linked: false, orders_to_expose: 4, store_orders_to_move: 1 }],
            error: null,
        });
        const r = await customerService.previewLink('c1', ' Ana@X.com ');
        expect(mocks.rpc).toHaveBeenCalledWith('admin_preview_customer_link', { p_customer_id: 'c1', p_email: 'ana@x.com' });
        expect(r).toEqual({ accountFound: true, accountConfirmed: true, accountIsStaff: false, accountAlreadyLinked: false, ordersToExpose: 4, storeOrdersToMove: 1 });
    });

    it('acepta tambien un objeto (no arreglo) como respuesta', async () => {
        mocks.rpc.mockResolvedValue({
            data: { account_found: false, account_confirmed: false, account_is_staff: false, account_already_linked: false, orders_to_expose: 0, store_orders_to_move: 0 },
            error: null,
        });
        const r = await customerService.previewLink('c1', 'a@b.co');
        expect(r.accountFound).toBe(false);
    });

    it('un error CLxxx se convierte en CustomerLinkError con clave i18n', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'CL001', message: 'customer_not_found' } });
        await expect(customerService.previewLink('c1', 'a@b.co')).rejects.toMatchObject({
            name: 'CustomerLinkError', code: 'CL001', i18nKey: 'customers.link.errors.CL001',
        });
    });
});

describe('customerService.linkStoreAccount (S4)', () => {
    it('llama admin_link_customer_to_store_account y devuelve {result, movedOrders}', async () => {
        mocks.rpc.mockResolvedValue({ data: [{ result: 'linked', moved_orders: 2 }], error: null });
        const r = await customerService.linkStoreAccount('c1', 'Ana@X.com');
        expect(mocks.rpc).toHaveBeenCalledWith('admin_link_customer_to_store_account', { p_customer_id: 'c1', p_email: 'ana@x.com' });
        expect(r).toEqual({ result: 'linked', movedOrders: 2 });
    });

    it.each(['CL002', 'CL003', 'CL004', 'CL005', 'CL006', 'CL007'])('mapea %s a su clave i18n', async (code) => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code, message: 'x' } });
        const err = await customerService.linkStoreAccount('c1', 'a@b.co').catch((e) => e);
        expect(err).toBeInstanceOf(CustomerLinkError);
        expect(err.i18nKey).toBe(`customers.link.errors.${code}`);
    });

    it('42501 (sin permiso) se mapea a la clave forbidden', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'forbidden' } });
        const err = await customerService.linkStoreAccount('c1', 'a@b.co').catch((e) => e);
        expect(err.i18nKey).toBe('customers.link.errors.forbidden');
    });

    it('rechaza un email invalido sin llamar al RPC', async () => {
        await expect(customerService.linkStoreAccount('c1', 'no-es-email')).rejects.toMatchObject({ code: 'invalid_email' });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
});

describe('customerService.unlinkStoreAccount (S4)', () => {
    it('llama admin_unlink_customer_store_account', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: null });
        await customerService.unlinkStoreAccount('c1');
        expect(mocks.rpc).toHaveBeenCalledWith('admin_unlink_customer_store_account', { p_customer_id: 'c1' });
    });

    it('CL008 (no vinculado) -> clave i18n', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'CL008', message: 'not_linked' } });
        await expect(customerService.unlinkStoreAccount('c1')).rejects.toMatchObject({ i18nKey: 'customers.link.errors.CL008' });
    });
});

describe('linkErrorKey', () => {
    it('codigo desconocido -> clave generica', () => {
        expect(linkErrorKey('XX999')).toBe('customers.link.errors.unknown');
        expect(linkErrorKey(undefined)).toBe('customers.link.errors.unknown');
    });
});
