import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ previewLink: vi.fn(), linkStoreAccount: vi.fn(), unlinkStoreAccount: vi.fn(), showToast: vi.fn() }));

vi.mock('../../../../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/customerService')>()),
    customerService: { previewLink: mocks.previewLink, linkStoreAccount: mocks.linkStoreAccount, unlinkStoreAccount: mocks.unlinkStoreAccount },
}));
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));

import { LinkStoreAccountModal } from './LinkStoreAccountModal';
import { CustomerLinkError } from '../../../../services/customerService';

const customer = { id: 'c1', business_name: 'Tienda Ana', email: 'ana@x.com' } as never;
const preview = (over = {}) => ({ accountFound: true, accountConfirmed: true, accountIsStaff: false, accountAlreadyLinked: false, ordersToExpose: 4, storeOrdersToMove: 1, ...over });

beforeEach(() => vi.clearAllMocks());

describe('LinkStoreAccountModal (S4)', () => {
    it('no renderiza nada si esta cerrado', () => {
        const { container } = render(<LinkStoreAccountModal customer={customer} isOpen={false} onClose={vi.fn()} onLinked={vi.fn()} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('paso 1: email precargado; Buscar llama previewLink y muestra el paso 2 con la cantidad de pedidos', async () => {
        mocks.previewLink.mockResolvedValue(preview());
        render(<LinkStoreAccountModal customer={customer} isOpen onClose={vi.fn()} onLinked={vi.fn()} />);
        const input = screen.getByLabelText(/correo electr/i) as HTMLInputElement;
        expect(input.value).toBe('ana@x.com');
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        expect(await screen.findByText(/4 pedidos/i)).toBeInTheDocument();
        expect(mocks.previewLink).toHaveBeenCalledWith('c1', 'ana@x.com');
        expect(screen.getByRole('button', { name: /confirmar v[ií]nculo/i })).toBeEnabled();
    });

    it('singular: "1 pedido" (no "1 pedidos") en la vista previa', async () => {
        mocks.previewLink.mockResolvedValue(preview({ ordersToExpose: 1, storeOrdersToMove: 1 }));
        render(<LinkStoreAccountModal customer={customer} isOpen onClose={vi.fn()} onLinked={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        expect(await screen.findByText(/verá 1 pedido de este cliente/i)).toBeInTheDocument();
        expect(screen.getByText(/1 pedido hecho desde la tienda se moverá/i)).toBeInTheDocument();
        expect(screen.queryByText(/1 pedidos/i)).toBeNull();
    });

    it('cuenta no encontrada: mensaje y sin boton de confirmar', async () => {
        mocks.previewLink.mockResolvedValue(preview({ accountFound: false, accountConfirmed: false }));
        render(<LinkStoreAccountModal customer={customer} isOpen onClose={vi.fn()} onLinked={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        expect(await screen.findByText(/no existe una cuenta/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /confirmar v[ií]nculo/i })).toBeNull();
    });

    it('cuenta sin confirmar: no permite confirmar', async () => {
        mocks.previewLink.mockResolvedValue(preview({ accountConfirmed: false }));
        render(<LinkStoreAccountModal customer={customer} isOpen onClose={vi.fn()} onLinked={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        expect(await screen.findByText(/no ha confirmado/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /confirmar v[ií]nculo/i })).toBeNull();
    });

    it('cuenta de staff / ya vinculada: bloquea', async () => {
        mocks.previewLink.mockResolvedValue(preview({ accountIsStaff: true }));
        const { unmount } = render(<LinkStoreAccountModal customer={customer} isOpen onClose={vi.fn()} onLinked={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        expect(await screen.findByText(/personal interno/i)).toBeInTheDocument();
        unmount();
        mocks.previewLink.mockResolvedValue(preview({ accountAlreadyLinked: true }));
        render(<LinkStoreAccountModal customer={customer} isOpen onClose={vi.fn()} onLinked={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        expect(await screen.findByText(/ya est[aá] vinculada/i)).toBeInTheDocument();
    });

    it('confirmar: llama linkStoreAccount, avisa con toast y notifica onLinked + onClose', async () => {
        mocks.previewLink.mockResolvedValue(preview());
        mocks.linkStoreAccount.mockResolvedValue({ result: 'linked', movedOrders: 1 });
        const onLinked = vi.fn(); const onClose = vi.fn();
        render(<LinkStoreAccountModal customer={customer} isOpen onClose={onClose} onLinked={onLinked} />);
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        fireEvent.click(await screen.findByRole('button', { name: /confirmar v[ií]nculo/i }));
        await waitFor(() => expect(onLinked).toHaveBeenCalled());
        expect(mocks.linkStoreAccount).toHaveBeenCalledWith('c1', 'ana@x.com');
        expect(mocks.showToast).toHaveBeenCalledWith(expect.any(String), 'success');
        expect(onClose).toHaveBeenCalled();
    });

    it('error CLxxx del servidor: muestra el mensaje i18n y no cierra', async () => {
        mocks.previewLink.mockResolvedValue(preview());
        mocks.linkStoreAccount.mockRejectedValue(new CustomerLinkError('CL006'));
        const onLinked = vi.fn(); const onClose = vi.fn();
        render(<LinkStoreAccountModal customer={customer} isOpen onClose={onClose} onLinked={onLinked} />);
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        fireEvent.click(await screen.findByRole('button', { name: /confirmar v[ií]nculo/i }));
        expect(await screen.findByText(/ya est[aá] vinculada/i)).toBeInTheDocument();
        expect(onLinked).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });
});
