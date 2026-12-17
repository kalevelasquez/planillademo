import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('./authService', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { SaleUnitError, getTenantSaleUnit, setTenantSaleUnit } from './tenantSaleUnitService';

describe('tenantSaleUnitService', () => {
    beforeEach(() => rpc.mockReset());

    it('getTenantSaleUnit calls get_tenant_sale_unit and returns the unit', async () => {
        rpc.mockResolvedValue({ data: 'caja', error: null });
        expect(await getTenantSaleUnit()).toBe('caja');
        expect(rpc).toHaveBeenCalledWith('get_tenant_sale_unit');
    });

    it('getTenantSaleUnit falls back to unidad when the value is missing or unknown', async () => {
        rpc.mockResolvedValue({ data: null, error: null });
        expect(await getTenantSaleUnit()).toBe('unidad');
        rpc.mockResolvedValue({ data: 'kilo', error: null });
        expect(await getTenantSaleUnit()).toBe('unidad');
    });

    it('setTenantSaleUnit calls set_tenant_sale_unit with p_unit and returns the stored unit', async () => {
        rpc.mockResolvedValue({ data: 'libra', error: null });
        expect(await setTenantSaleUnit('libra')).toBe('libra');
        expect(rpc).toHaveBeenCalledWith('set_tenant_sale_unit', { p_unit: 'libra' });
    });

    it.each([
        ['42501', 'settings.saleUnit.adminOnly'],
        ['22023', 'settings.saleUnit.invalid'],
        ['XX000', 'settings.saleUnit.error'],
    ])('error %s -> %s (never exposes the DB message)', async (code, key) => {
        rpc.mockResolvedValue({ data: null, error: { code, message: 'secreto interno' } });
        const err = await setTenantSaleUnit('caja').catch((e) => e);
        expect(err).toBeInstanceOf(SaleUnitError);
        expect(err.i18nKey).toBe(key);
        expect(err.message).not.toContain('secreto');
        const err2 = await getTenantSaleUnit().catch((e) => e);
        expect(err2.i18nKey).toBe(key);
    });
});
