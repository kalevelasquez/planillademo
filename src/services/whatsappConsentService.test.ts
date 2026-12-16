import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
const limit = vi.fn();
const order = vi.fn(() => ({ limit }));
const eq = vi.fn(() => ({ order }));
const select = vi.fn(() => ({ eq }));
const from = vi.fn((table: string) => { void table; return { select }; });
vi.mock('./authService', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (...a: unknown[]) => from(...(a as [string])) } }));

import { WhatsappConsentError, listCustomerConsents, setCustomerConsent } from './whatsappConsentService';

const dbRow = {
    id: 'c1', customer_id: 'cust-1', category: 'marketing', status: 'opted_in', source: 'staff',
    note: 'Aceptó por teléfono', created_at: '2026-12-10T10:00:00Z',
};

describe('whatsappConsentService', () => {
    beforeEach(() => {
        rpc.mockReset(); limit.mockReset(); order.mockClear(); eq.mockClear(); select.mockClear(); from.mockClear();
    });

    it('listCustomerConsents: SELECT de la tabla, por cliente, mas reciente primero, limit 20', async () => {
        limit.mockResolvedValue({ data: [dbRow], error: null });
        const r = await listCustomerConsents('cust-1');
        expect(from).toHaveBeenCalledWith('whatsapp_consents');
        expect(select).toHaveBeenCalledWith('id, customer_id, category, status, source, note, created_at');
        expect(eq).toHaveBeenCalledWith('customer_id', 'cust-1');
        expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
        expect(limit).toHaveBeenCalledWith(20);
        expect(r).toEqual([{
            id: 'c1', customerId: 'cust-1', category: 'marketing', status: 'opted_in', source: 'staff',
            note: 'Aceptó por teléfono', createdAt: '2026-12-10T10:00:00Z',
        }]);
    });

    it('listCustomerConsents descarta filas con categoria/estado desconocidos', async () => {
        limit.mockResolvedValue({ data: [{ ...dbRow, category: 'otra' }, { ...dbRow, id: 'c2', status: 'x' }], error: null });
        expect(await listCustomerConsents('cust-1')).toEqual([]);
    });

    it('listCustomerConsents: error -> WhatsappConsentError generic', async () => {
        limit.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'interno' } });
        await expect(listCustomerConsents('cust-1')).rejects.toMatchObject({ i18nKey: 'customerProfile.consent.errors.generic' });
    });

    it('setCustomerConsent llama set_customer_whatsapp_consent con p_* y nota recortada', async () => {
        rpc.mockResolvedValue({ data: { ok: true }, error: null });
        await setCustomerConsent({ customerId: 'cust-1', category: 'utility', status: 'opted_out', note: '  Pidió la baja  ' });
        expect(rpc).toHaveBeenCalledWith('set_customer_whatsapp_consent', {
            p_customer_id: 'cust-1', p_category: 'utility', p_status: 'opted_out', p_note: 'Pidió la baja',
        });
    });

    it.each([
        ['42501', 'forbidden', 'customerProfile.consent.errors.forbidden'],
        ['22023', 'invalid_note', 'customerProfile.consent.errors.invalidNote'],
        ['22023', 'invalid_consent', 'customerProfile.consent.errors.generic'],
        ['P0002', 'customer_not_found', 'customerProfile.consent.errors.notFound'],
        ['XX000', 'boom', 'customerProfile.consent.errors.generic'],
    ])('error %s/%s -> %s', async (code, message, key) => {
        rpc.mockResolvedValue({ data: null, error: { code, message } });
        const err = await setCustomerConsent({ customerId: 'c', category: 'marketing', status: 'opted_in', note: 'nota ok' }).catch((e) => e);
        expect(err).toBeInstanceOf(WhatsappConsentError);
        expect(err.i18nKey).toBe(key);
    });
});
