import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    unlinkStoreAccount: vi.fn(), previewLink: vi.fn(), linkStoreAccount: vi.fn(), showToast: vi.fn(), updateCustomer: vi.fn(),
}));

vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../../../store/customerStore', () => ({ useCustomerStore: (sel: (s: unknown) => unknown) => sel({ updateCustomer: mocks.updateCustomer }) }));
vi.mock('../../../../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/customerService')>()),
    customerService: { unlinkStoreAccount: mocks.unlinkStoreAccount, previewLink: mocks.previewLink, linkStoreAccount: mocks.linkStoreAccount },
}));

import { useCustomerLinkFlow } from './useCustomerLinkFlow';
import { CustomerLinkError } from '../../../../services/customerService';

const base = { id: 'c1', business_name: 'Tienda Ana', email: 'ana@x.com', source: null, auth_user_id: null, linked_at: null } as never;
const linked = { ...(base as object), auth_user_id: 'u1', linked_at: '2026-12-01T00:00:00Z' } as never;

/** Arnes minimo: dos disparadores externos (como los del menu) + los modales que devuelve el hook. */
const Harness = ({ customer, onChanged }: { customer: never; onChanged?: () => void }) => {
    const flow = useCustomerLinkFlow(customer, { onChanged });
    return (
        <>
            <span data-testid="state">{flow.isLinked ? 'linked' : 'unlinked'}</span>
            <button onClick={flow.startLink}>disparar-vincular</button>
            <button onClick={flow.startUnlink}>disparar-desvincular</button>
            {flow.modals}
        </>
    );
};

beforeEach(() => vi.clearAllMocks());

describe('useCustomerLinkFlow (R5a)', () => {
    it('isLinked refleja linked_at de la ficha', () => {
        const { rerender } = render(<Harness customer={base} />);
        expect(screen.getByTestId('state')).toHaveTextContent('unlinked');
        rerender(<Harness customer={linked} />);
        expect(screen.getByTestId('state')).toHaveTextContent('linked');
    });

    it('startLink abre el modal de vincular y vincular con exito llama onChanged y actualiza el store', async () => {
        const onChanged = vi.fn();
        mocks.previewLink.mockResolvedValue({ accountFound: true, accountConfirmed: true, accountIsStaff: false, accountAlreadyLinked: false, ordersToExpose: 1, storeOrdersToMove: 0 });
        mocks.linkStoreAccount.mockResolvedValue(undefined);
        render(<Harness customer={base} onChanged={onChanged} />);
        expect(screen.queryByRole('dialog')).toBeNull();
        fireEvent.click(screen.getByText('disparar-vincular'));
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        fireEvent.click(await screen.findByRole('button', { name: /confirmar v[ií]nculo/i }));
        await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
        expect(mocks.updateCustomer).toHaveBeenCalledWith('c1', { linked_at: expect.any(String) });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('startUnlink pide confirmacion; confirmar desvincula, actualiza el store y llama onChanged', async () => {
        const onChanged = vi.fn();
        mocks.unlinkStoreAccount.mockResolvedValue(undefined);
        render(<Harness customer={linked} onChanged={onChanged} />);
        fireEvent.click(screen.getByText('disparar-desvincular'));
        expect(mocks.unlinkStoreAccount).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: /^desvincular cuenta$/i }));
        await waitFor(() => expect(mocks.unlinkStoreAccount).toHaveBeenCalledWith('c1'));
        expect(mocks.updateCustomer).toHaveBeenCalledWith('c1', { auth_user_id: null, linked_at: null });
        expect(onChanged).toHaveBeenCalledTimes(1);
    });

    it('error al desvincular: toast de error, sin onChanged ni cambio en el store', async () => {
        const onChanged = vi.fn();
        mocks.unlinkStoreAccount.mockRejectedValue(new CustomerLinkError('CL008'));
        render(<Harness customer={linked} onChanged={onChanged} />);
        fireEvent.click(screen.getByText('disparar-desvincular'));
        fireEvent.click(screen.getByRole('button', { name: /^desvincular cuenta$/i }));
        await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(expect.any(String), 'error'));
        expect(onChanged).not.toHaveBeenCalled();
        expect(mocks.updateCustomer).not.toHaveBeenCalled();
    });

    it('sin onChanged el flujo funciona igual (boton de la lista)', async () => {
        mocks.unlinkStoreAccount.mockResolvedValue(undefined);
        render(<Harness customer={linked} />);
        fireEvent.click(screen.getByText('disparar-desvincular'));
        fireEvent.click(screen.getByRole('button', { name: /^desvincular cuenta$/i }));
        await waitFor(() => expect(mocks.updateCustomer).toHaveBeenCalledWith('c1', { auth_user_id: null, linked_at: null }));
    });
});
