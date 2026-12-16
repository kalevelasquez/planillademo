import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    updateCustomer: vi.fn(),
    createCustomer: vi.fn(),
    updateCustomerSeller: vi.fn(),
    toast: vi.fn(),
}));

vi.mock('../../../../store/authStore', () => {
    const state = { profile: { tenant_id: 't1', role: 'admin', roles: ['admin'] } };
    return { useAuthStore: Object.assign(() => state, { getState: () => state }) };
});
vi.mock('../../../../hooks/usePermissions', () => ({ usePermissions: () => ({ canAssignSeller: false }) }));
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../../services/tenantService', () => ({ tenantService: { getTenantEmployees: vi.fn().mockResolvedValue([]) } }));
vi.mock('../../../../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/customerService')>()),
    customerService: {
        updateCustomer: mocks.updateCustomer,
        createCustomer: mocks.createCustomer,
        updateCustomerSeller: mocks.updateCustomerSeller,
    },
}));

import i18n from '../../../../config/i18n';
import { useCustomerManagement } from './useCustomerManagement';
import { useCustomerStore } from '../../../../store/customerStore';
import type { Customer } from '../../../../services/customerService';

const CUSTOMER: Customer = {
    id: 'c1', tenant_id: 't1', assigned_seller_id: null, business_name: 'Tienda Ana', contact_name: 'Ana', phone: '50377772397',
    status: 'activo', price_type: 'cliente', created_at: '2026-12-02T10:00:00Z', deleted_at: null, source: null,
};
const submit = { preventDefault: () => {} } as never;

beforeEach(() => {
    vi.clearAllMocks();
    useCustomerStore.setState({ ...useCustomerStore.getInitialState(), customers: [CUSTOMER] }, true);
    mocks.updateCustomer.mockResolvedValue({ ...CUSTOMER, contact_name: 'Ana Maria' });
    mocks.createCustomer.mockResolvedValue({ ...CUSTOMER, id: 'n1' });
    mocks.updateCustomerSeller.mockResolvedValue(undefined);
});

describe('useCustomerManagement - onCustomerChanged (R5a)', () => {
    it('tras editar con exito avisa una vez y conserva la actualizacion del store', async () => {
        const onCustomerChanged = vi.fn();
        const { result } = renderHook(() => useCustomerManagement({ onCustomerChanged }));
        act(() => result.current.openEditModal(CUSTOMER));
        await act(async () => { await result.current.handleSaveCustomer(submit); });
        expect(onCustomerChanged).toHaveBeenCalledTimes(1);
        expect(useCustomerStore.getState().customers.find((c) => c.id === 'c1')?.contact_name).toBe('Ana Maria');
    });

    it('tras crear con exito tambien avisa', async () => {
        const onCustomerChanged = vi.fn();
        const { result } = renderHook(() => useCustomerManagement({ onCustomerChanged }));
        act(() => result.current.openCreateModal());
        act(() => result.current.updateField('businessName', 'Tienda Nueva'));
        await act(async () => { await result.current.handleSaveCustomer(submit); });
        expect(onCustomerChanged).toHaveBeenCalledTimes(1);
        expect(useCustomerStore.getState().customers.map((c) => c.id)).toContain('n1');
    });

    it('si el guardado falla NO avisa y deja el error en el hook', async () => {
        mocks.updateCustomer.mockRejectedValue(new Error('boom'));
        const onCustomerChanged = vi.fn();
        const { result } = renderHook(() => useCustomerManagement({ onCustomerChanged }));
        act(() => result.current.openEditModal(CUSTOMER));
        await act(async () => { await result.current.handleSaveCustomer(submit); });
        expect(onCustomerChanged).not.toHaveBeenCalled();
        expect(result.current.error).toBe('boom');
    });

    it('si falla la validacion del email NO avisa', async () => {
        const onCustomerChanged = vi.fn();
        const { result } = renderHook(() => useCustomerManagement({ onCustomerChanged }));
        act(() => result.current.openEditModal(CUSTOMER));
        act(() => result.current.updateField('email', 'no-es-un-correo'));
        await act(async () => { await result.current.handleSaveCustomer(submit); });
        expect(mocks.updateCustomer).not.toHaveBeenCalled();
        expect(onCustomerChanged).not.toHaveBeenCalled();
    });

    it('asignar vendedor con exito avisa y actualiza el store; si falla, no avisa', async () => {
        const onCustomerChanged = vi.fn();
        const { result } = renderHook(() => useCustomerManagement({ onCustomerChanged }));
        await act(async () => { await result.current.handleAssignSeller('c1', 's2'); });
        expect(mocks.updateCustomerSeller).toHaveBeenCalledWith('c1', 's2');
        expect(onCustomerChanged).toHaveBeenCalledTimes(1);
        expect(useCustomerStore.getState().customers[0].assigned_seller_id).toBe('s2');

        mocks.updateCustomerSeller.mockRejectedValue(new Error('x'));
        await act(async () => { await result.current.handleAssignSeller('c1', 's3'); });
        expect(onCustomerChanged).toHaveBeenCalledTimes(1);
    });

    it('handleAssignSeller devuelve true si asigna y false si falla (la lista que lo ignora no cambia)', async () => {
        const { result } = renderHook(() => useCustomerManagement());
        let ok: unknown;
        await act(async () => { ok = await result.current.handleAssignSeller('c1', 's2'); });
        expect(ok).toBe(true);
        mocks.updateCustomerSeller.mockRejectedValue(new Error('x'));
        await act(async () => { ok = await result.current.handleAssignSeller('c1', 's3'); });
        expect(ok).toBe(false);
        expect(mocks.toast).toHaveBeenLastCalledWith('No se pudo reasignar al vendedor. Intenta de nuevo.', 'error');
    });

    it('los toasts salen traducidos segun el idioma activo', async () => {
        await i18n.changeLanguage('en');
        try {
            const { result } = renderHook(() => useCustomerManagement());
            act(() => result.current.openEditModal(CUSTOMER));
            await act(async () => { await result.current.handleSaveCustomer(submit); });
            expect(mocks.toast).toHaveBeenLastCalledWith('Customer updated successfully.', 'success');
            await act(async () => { await result.current.handleAssignSeller('c1', 's2'); });
            expect(mocks.toast).toHaveBeenLastCalledWith('Seller assignment updated successfully.', 'success');
        } finally {
            await i18n.changeLanguage('es');
        }
    });

    it('sin opciones el hook sigue funcionando igual (lista de clientes)', async () => {
        const { result } = renderHook(() => useCustomerManagement());
        act(() => result.current.openEditModal(CUSTOMER));
        await act(async () => { await result.current.handleSaveCustomer(submit); });
        expect(mocks.updateCustomer).toHaveBeenCalledTimes(1);
        expect(result.current.isModalOpen).toBe(false);
    });
});
