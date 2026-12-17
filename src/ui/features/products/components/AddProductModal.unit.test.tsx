import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const createManualProduct = vi.fn();
vi.mock('../../../../services/productService', () => ({
    productService: { createManualProduct: (...a: unknown[]) => createManualProduct(...a) },
}));
vi.mock('../../../../services/authService', () => ({ supabase: {} }));
vi.mock('../../../../services/auditService', () => ({ auditService: { logAction: vi.fn() } }));

const getTenantSaleUnit = vi.fn();
vi.mock('../../../../services/tenantSaleUnitService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/tenantSaleUnitService')>()),
    getTenantSaleUnit: () => getTenantSaleUnit(),
}));

vi.mock('../../../../store/authStore', () => {
    const state = () => ({ profile: { tenant_id: 't1' }, permissions: [{ resource: 'inventario', can_create: true, can_edit: false }] });
    return { useAuthStore: Object.assign(() => state(), { getState: state }) };
});

import { AddProductModal } from './AddProductModal';
import i18n from '../../../../config/i18n';

const fillRequired = () => {
    const set = (placeholder: string, v: string) =>
        fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: v } });
    set('Ej: Manzana Gala', 'Manzana Gala');
    set('Ej: 100s', '100s');
    set('Ej: Washington', 'Wash');
    set('Ej: Frutas', 'Frutas');
    set('Ej: EMB-001', 'EMB-1');
    set('0', '5');
    set('0.00', '2.5');
    fireEvent.change(screen.getByDisplayValue('Seleccionar calidad'), { target: { value: 'PRIMERA' } });
};

const unitSelect = () => screen.getByLabelText(i18n.t('inventory.add.unitLabel')) as HTMLSelectElement;
const save = () => fireEvent.click(screen.getByText('Guardar producto'));

beforeEach(() => {
    createManualProduct.mockReset().mockResolvedValue({ isDuplicate: false, productId: 'new1' });
    getTenantSaleUnit.mockReset().mockResolvedValue('caja');
});

describe('AddProductModal - unidad de venta (2b)', () => {
    it('the selector is PRESELECTED to the tenant default and lists the six units', async () => {
        render(<AddProductModal onClose={vi.fn()} onSuccess={vi.fn()} />);
        await waitFor(() => expect(unitSelect().value).toBe('caja'));
        const values = Array.from(unitSelect().options).map(o => o.value).filter(Boolean);
        expect(values).toEqual(['caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena']);
    });

    it('Create with default: keeping the default stores sale_unit NULL', async () => {
        render(<AddProductModal onClose={vi.fn()} onSuccess={vi.fn()} />);
        await waitFor(() => expect(unitSelect().value).toBe('caja'));
        fillRequired();
        save();
        await waitFor(() => expect(createManualProduct).toHaveBeenCalled());
        expect(createManualProduct.mock.calls[0][0]).toMatchObject({ sale_unit: null });
    });

    it('Create with another unit: the chosen unit is stored', async () => {
        render(<AddProductModal onClose={vi.fn()} onSuccess={vi.fn()} />);
        await waitFor(() => expect(unitSelect().value).toBe('caja'));
        fillRequired();
        fireEvent.change(unitSelect(), { target: { value: 'libra' } });
        save();
        await waitFor(() => expect(createManualProduct).toHaveBeenCalled());
        expect(createManualProduct.mock.calls[0][0]).toMatchObject({ sale_unit: 'libra' });
    });

    it('if the tenant default cannot be read (non-admin), falls back to unidad and still saves NULL for it', async () => {
        getTenantSaleUnit.mockRejectedValue(new Error('forbidden'));
        render(<AddProductModal onClose={vi.fn()} onSuccess={vi.fn()} />);
        await waitFor(() => expect(unitSelect().value).toBe('unidad'));
        fillRequired();
        save();
        await waitFor(() => expect(createManualProduct).toHaveBeenCalled());
        expect(createManualProduct.mock.calls[0][0]).toMatchObject({ sale_unit: null });
    });

    it('a late-arriving default does not overwrite a unit the user already picked', async () => {
        let resolveUnit: (u: string) => void = () => undefined;
        getTenantSaleUnit.mockReturnValue(new Promise<string>(r => { resolveUnit = r; }));
        render(<AddProductModal onClose={vi.fn()} onSuccess={vi.fn()} />);
        fireEvent.change(unitSelect(), { target: { value: 'docena' } });
        resolveUnit('caja');
        await waitFor(() => expect(getTenantSaleUnit).toHaveBeenCalled());
        await Promise.resolve();
        expect(unitSelect().value).toBe('docena');
    });
});
