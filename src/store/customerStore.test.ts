import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ getCustomers: vi.fn() }));

vi.mock('../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../services/customerService')>()),
    customerService: { getCustomers: mocks.getCustomers },
}));

import { useCustomerStore } from './customerStore';

beforeEach(() => {
    vi.clearAllMocks();
    useCustomerStore.setState(useCustomerStore.getInitialState(), true);
    mocks.getCustomers.mockResolvedValue({ data: [], total: 0 });
});

describe('customerStore - invitados ocultos por defecto (E4.3)', () => {
    it('el estado inicial oculta invitados', () => {
        expect(useCustomerStore.getState().filters.hideGuests).toBe(true);
    });

    it('fetchCustomers sin filtros explicitos usa el estado (hideGuests:true)', async () => {
        await useCustomerStore.getState().fetchCustomers(1, '');
        expect(mocks.getCustomers).toHaveBeenCalledWith(1, '', expect.objectContaining({ hideGuests: true }), expect.any(Number));
    });

    it('al apagar el filtro, fetchPage manda hideGuests:false', async () => {
        useCustomerStore.getState().setFilters({ hideGuests: false });
        await useCustomerStore.getState().fetchPage(1);
        expect(mocks.getCustomers).toHaveBeenCalledWith(1, '', expect.objectContaining({ hideGuests: false }), expect.any(Number));
    });
});
