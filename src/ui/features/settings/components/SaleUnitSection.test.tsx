import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), toast: vi.fn() }));
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../../services/tenantSaleUnitService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/tenantSaleUnitService')>()),
    getTenantSaleUnit: mocks.get,
    setTenantSaleUnit: mocks.set,
}));

import { SaleUnitError } from '../../../../services/tenantSaleUnitService';
import { SaleUnitSection } from './SaleUnitSection';

const select = () => screen.getByLabelText('settings.saleUnit.label') as HTMLSelectElement;

describe('SaleUnitSection', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.get.mockResolvedValue('caja');
    });

    it('loads the current default and lists the six units in order', async () => {
        render(<SaleUnitSection />);
        await waitFor(() => expect(select().value).toBe('caja'));
        const values = Array.from(select().options).map((o) => o.value).filter(Boolean);
        expect(values).toEqual(['caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena']);
        expect(screen.getByText('settings.saleUnit.help')).toBeInTheDocument();
    });

    it('Admin changes the default: Guardar calls set with the chosen unit and toasts success', async () => {
        mocks.set.mockResolvedValue('libra');
        render(<SaleUnitSection />);
        await waitFor(() => expect(select().value).toBe('caja'));
        fireEvent.change(select(), { target: { value: 'libra' } });
        fireEvent.click(screen.getByRole('button', { name: 'settings.saleUnit.save' }));
        await waitFor(() => expect(mocks.set).toHaveBeenCalledWith('libra'));
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('settings.saleUnit.saved', 'success'));
    });

    it('Guardar is disabled until the selection changes', async () => {
        render(<SaleUnitSection />);
        await waitFor(() => expect(select().value).toBe('caja'));
        expect(screen.getByRole('button', { name: 'settings.saleUnit.save' })).toBeDisabled();
        fireEvent.change(select(), { target: { value: 'saco' } });
        expect(screen.getByRole('button', { name: 'settings.saleUnit.save' })).toBeEnabled();
    });

    it('server errors map to the translated key as an error toast', async () => {
        mocks.set.mockRejectedValue(new SaleUnitError('settings.saleUnit.adminOnly'));
        render(<SaleUnitSection />);
        await waitFor(() => expect(select().value).toBe('caja'));
        fireEvent.change(select(), { target: { value: 'bolsa' } });
        fireEvent.click(screen.getByRole('button', { name: 'settings.saleUnit.save' }));
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('settings.saleUnit.adminOnly', 'error'));
    });

    it('a load error shows an alert instead of the form (Non-admin cannot read it)', async () => {
        mocks.get.mockRejectedValue(new SaleUnitError('settings.saleUnit.adminOnly'));
        render(<SaleUnitSection />);
        expect(await screen.findByRole('alert')).toHaveTextContent('settings.saleUnit.adminOnly');
        expect(screen.queryByLabelText('settings.saleUnit.label')).not.toBeInTheDocument();
    });
});
