import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    updateCustomer: vi.fn(),
    createCustomer: vi.fn(),
    toast: vi.fn(),
}));

vi.mock('../../../../store/authStore', () => ({
    useAuthStore: () => ({ profile: { tenant_id: 't1', role: 'admin', roles: ['admin'] } }),
}));
vi.mock('../../../../hooks/usePermissions', () => ({ usePermissions: () => ({ canAssignSeller: false }) }));
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../../services/tenantService', () => ({ tenantService: { getTenantEmployees: vi.fn().mockResolvedValue([]) } }));
vi.mock('../../../../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/customerService')>()),
    customerService: {
        updateCustomer: mocks.updateCustomer,
        createCustomer: mocks.createCustomer,
        updateCustomerSeller: vi.fn(),
    },
}));

import { useCustomerManagement } from './useCustomerManagement';
import { useCustomerStore } from '../../../../store/customerStore';
import type { Customer } from '../../../../services/customerService';

const CUSTOMER: Customer = {
    id: 'c1', tenant_id: 't1', assigned_seller_id: null, business_name: 'Tienda Real', contact_name: 'Ana', phone: null,
    status: 'activo', price_type: 'cliente', created_at: '2026-12-02T10:00:00Z', deleted_at: null, email: 'ana@x.com',
};

const submit = async (result: { current: ReturnType<typeof useCustomerManagement> }) => {
    await act(async () => {
        await result.current.handleSaveCustomer({ preventDefault: () => {} } as never);
    });
};

beforeEach(() => {
    vi.clearAllMocks();
    useCustomerStore.setState(useCustomerStore.getInitialState(), true);
    mocks.updateCustomer.mockResolvedValue({ ...CUSTOMER });
    mocks.createCustomer.mockResolvedValue({ ...CUSTOMER, id: 'n1' });
});

describe('useCustomerManagement - campo Email (S3, CAL Guardar email / Email invalido)', () => {
    it('el formulario nuevo arranca con email vacio', () => {
        const { result } = renderHook(() => useCustomerManagement());
        act(() => result.current.openCreateModal());
        expect(result.current.formData.email).toBe('');
    });

    it('editar precarga el email de la ficha (y vacio si no tiene)', () => {
        const { result } = renderHook(() => useCustomerManagement());
        act(() => result.current.openEditModal(CUSTOMER));
        expect(result.current.formData.email).toBe('ana@x.com');
        act(() => result.current.openEditModal({ ...CUSTOMER, email: null }));
        expect(result.current.formData.email).toBe('');
    });

    it('crear: " Ana@X.com " viaja al servicio y el servicio lo normaliza (el hook no lo pierde)', async () => {
        const { result } = renderHook(() => useCustomerManagement());
        act(() => result.current.openCreateModal());
        act(() => result.current.updateField('businessName', 'Tienda Nueva'));
        act(() => result.current.updateField('email', ' Ana@X.com '));
        await submit(result);
        const payload = mocks.createCustomer.mock.calls[0][0] as Record<string, unknown>;
        expect(payload.email).toBe('ana@x.com');
    });

    it('crear sin email envia null (campo opcional)', async () => {
        const { result } = renderHook(() => useCustomerManagement());
        act(() => result.current.openCreateModal());
        act(() => result.current.updateField('businessName', 'Tienda Nueva'));
        await submit(result);
        const payload = mocks.createCustomer.mock.calls[0][0] as Record<string, unknown>;
        expect(payload.email).toBeNull();
    });

    it('editar: el email modificado se envia normalizado', async () => {
        const { result } = renderHook(() => useCustomerManagement());
        act(() => result.current.openEditModal(CUSTOMER));
        act(() => result.current.updateField('email', '  BOB@Tienda.com '));
        await submit(result);
        expect(mocks.updateCustomer.mock.calls[0][1]).toMatchObject({ email: 'bob@tienda.com' });
    });

    it('formato invalido: NO llama al servicio y muestra el mensaje i18n (no la clave cruda)', async () => {
        const { result } = renderHook(() => useCustomerManagement());
        act(() => result.current.openCreateModal());
        act(() => result.current.updateField('businessName', 'Tienda Nueva'));
        act(() => result.current.updateField('email', 'no-es-email'));
        await submit(result);
        expect(mocks.createCustomer).not.toHaveBeenCalled();
        expect(result.current.error).toBeTruthy();
        expect(result.current.error).not.toBe('customers.error_email_invalid');
        expect(result.current.isModalOpen).toBe(true);
    });
});
