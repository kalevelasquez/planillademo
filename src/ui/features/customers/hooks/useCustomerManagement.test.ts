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

const GUEST: Customer = {
    id: 'g1', tenant_id: 't1', assigned_seller_id: null, business_name: 'Ana Invitada', contact_name: 'Ana', phone: '50377772397',
    status: 'activo', price_type: 'cliente', created_at: '2026-12-02T10:00:00Z', deleted_at: null, source: 'whatsapp',
};

beforeEach(() => {
    vi.clearAllMocks();
    useCustomerStore.setState(useCustomerStore.getInitialState(), true);
    mocks.updateCustomer.mockResolvedValue({ ...GUEST });
});

describe('useCustomerManagement - clientes invitados (E4.3)', () => {
    it('editar un invitado NUNCA envia `source` (no se puede convertir ni limpiar desde el modal)', async () => {
        const { result } = renderHook(() => useCustomerManagement());
        act(() => result.current.openEditModal(GUEST));
        await act(async () => {
            await result.current.handleSaveCustomer({ preventDefault: () => {} } as never);
        });
        expect(mocks.updateCustomer).toHaveBeenCalledTimes(1);
        const payload = mocks.updateCustomer.mock.calls[0][1] as Record<string, unknown>;
        expect('source' in payload).toBe(false);
    });

    it('crear un cliente desde el panel tampoco envia `source` (queda NULL = cliente normal)', async () => {
        mocks.createCustomer.mockResolvedValue({ ...GUEST, id: 'n1', source: null });
        const { result } = renderHook(() => useCustomerManagement());
        act(() => result.current.openCreateModal());
        act(() => result.current.updateField('businessName', 'Tienda Nueva'));
        await act(async () => {
            await result.current.handleSaveCustomer({ preventDefault: () => {} } as never);
        });
        const payload = mocks.createCustomer.mock.calls[0][0] as Record<string, unknown>;
        expect('source' in payload).toBe(false);
    });
});
