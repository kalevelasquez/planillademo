import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Customer } from '../../../../services/customerService';

vi.mock('react-i18next', () => i18nMock());

const updateCustomerSvc = vi.fn();
vi.mock('../../../../services/customerService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/customerService')>()),
    customerService: { updateCustomer: (...a: unknown[]) => updateCustomerSvc(...a) },
}));
const storeUpdate = vi.fn();
vi.mock('../../../../store/customerStore', () => ({ useCustomerStore: () => ({ updateCustomer: storeUpdate }) }));
const showToast = vi.fn();
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast }) }));

import { useCustomerStatusChange } from './useCustomerStatusChange';

const active = { id: 'c1', business_name: 'Tienda Ana', status: 'activo' } as unknown as Customer;
const inactive = { id: 'c2', business_name: 'Tienda Beto', status: 'inactivo' } as unknown as Customer;

const onChanged = vi.fn();
const Harness = () => {
    const { request, modal } = useCustomerStatusChange({ onChanged });
    return (
        <>
            <button onClick={() => request(active, 'inactivo')}>deactivate-c1</button>
            <button onClick={() => request(inactive, 'activo')}>reactivate-c2</button>
            {modal}
        </>
    );
};

beforeEach(() => {
    vi.clearAllMocks();
    updateCustomerSvc.mockResolvedValue({});
});

describe('useCustomerStatusChange (R4b D9)', () => {
    it('sin solicitud no hay modal de confirmacion', () => {
        render(<Harness />);
        expect(screen.queryByRole('button', { name: 'customerProfile.status.confirmDeactivate' })).toBeNull();
    });

    it('desactivar: pide confirmacion con el nombre y NO llama al servicio hasta confirmar', () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('deactivate-c1'));
        expect(screen.getByRole('button', { name: 'customerProfile.status.confirmDeactivate' })).toBeInTheDocument();
        expect(updateCustomerSvc).not.toHaveBeenCalled();
    });

    it('confirmar desactivar: updateCustomer(id,{status:inactivo}) + store + toast de exito + onChanged', async () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('deactivate-c1'));
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.confirmDeactivate' }));
        await waitFor(() => expect(updateCustomerSvc).toHaveBeenCalledWith('c1', { status: 'inactivo' }));
        await waitFor(() => expect(storeUpdate).toHaveBeenCalledWith('c1', { status: 'inactivo' }));
        expect(showToast).toHaveBeenCalledWith('customerProfile.status.success', 'success');
        expect(onChanged).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByRole('button', { name: 'customerProfile.status.confirmDeactivate' })).toBeNull());
    });

    it('reactivar (cliente inactivo): confirma con el texto de reactivar y guarda status activo', async () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('reactivate-c2'));
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.confirmReactivate' }));
        await waitFor(() => expect(updateCustomerSvc).toHaveBeenCalledWith('c2', { status: 'activo' }));
        expect(storeUpdate).toHaveBeenCalledWith('c2', { status: 'activo' });
    });

    it('cancelar: no hay llamada al servicio ni al store y el modal se cierra', async () => {
        render(<Harness />);
        fireEvent.click(screen.getByText('deactivate-c1'));
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.cancel' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'customerProfile.status.confirmDeactivate' })).toBeNull());
        expect(updateCustomerSvc).not.toHaveBeenCalled();
        expect(storeUpdate).not.toHaveBeenCalled();
        expect(onChanged).not.toHaveBeenCalled();
    });

    it('error del servicio: toast de error, sin tocar el store ni onChanged', async () => {
        updateCustomerSvc.mockRejectedValueOnce(new Error('rls'));
        render(<Harness />);
        fireEvent.click(screen.getByText('deactivate-c1'));
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.status.confirmDeactivate' }));
        await waitFor(() => expect(showToast).toHaveBeenCalledWith('customerProfile.status.error', 'error'));
        expect(storeUpdate).not.toHaveBeenCalled();
        expect(onChanged).not.toHaveBeenCalled();
    });
});
