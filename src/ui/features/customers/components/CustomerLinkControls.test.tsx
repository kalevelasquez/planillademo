import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    perms: { isAdmin: false, isSupervisor: false } as { isAdmin: boolean; isSupervisor: boolean },
    unlinkStoreAccount: vi.fn(), previewLink: vi.fn(), linkStoreAccount: vi.fn(), showToast: vi.fn(), updateCustomer: vi.fn(),
}));

vi.mock('../../../../hooks/usePermissions', () => ({ usePermissions: () => mocks.perms }));
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../../../store/customerStore', () => ({ useCustomerStore: (sel: (s: unknown) => unknown) => sel({ updateCustomer: mocks.updateCustomer }) }));
vi.mock('../../../../services/customerService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/customerService')>()),
    customerService: { unlinkStoreAccount: mocks.unlinkStoreAccount, previewLink: mocks.previewLink, linkStoreAccount: mocks.linkStoreAccount },
}));

import { CustomerLinkControls, LinkedBadge } from './CustomerLinkControls';

const base = { id: 'c1', business_name: 'Tienda Ana', email: 'ana@x.com', source: null, auth_user_id: null, linked_at: null } as never;
const linked = { ...(base as object), auth_user_id: 'u1', linked_at: '2026-12-01T00:00:00Z' } as never;

beforeEach(() => { vi.clearAllMocks(); mocks.perms = { isAdmin: false, isSupervisor: false }; });

describe('LinkedBadge (S4)', () => {
    it('muestra "Vinculado" solo si hay linked_at', () => {
        const { rerender } = render(<LinkedBadge linkedAt={null} />);
        expect(screen.queryByText('Vinculado')).toBeNull();
        rerender(<LinkedBadge linkedAt="2026-12-01T00:00:00Z" />);
        expect(screen.getByText('Vinculado')).toBeInTheDocument();
    });
});

describe('CustomerLinkControls (S4)', () => {
    it('vendedor: no muestra ningun boton', () => {
        const { container } = render(<CustomerLinkControls customer={base} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('admin: cliente sin vinculo muestra Vincular; abre el modal', () => {
        mocks.perms = { isAdmin: true, isSupervisor: false };
        render(<CustomerLinkControls customer={base} />);
        fireEvent.click(screen.getByRole('button', { name: /vincular cuenta/i }));
        expect(screen.getByRole('button', { name: /buscar cuenta/i })).toBeInTheDocument();
    });

    it('los modales se montan en document.body (portal), no dentro de la fila de la tabla', () => {
        mocks.perms = { isAdmin: true, isSupervisor: false };
        const { container, rerender } = render(<CustomerLinkControls customer={base} />);
        fireEvent.click(screen.getByRole('button', { name: /vincular cuenta/i }));
        const dialog = screen.getByRole('dialog');
        expect(container.contains(dialog)).toBe(false);
        expect(document.body.contains(dialog)).toBe(true);

        rerender(<CustomerLinkControls customer={linked} />);
        fireEvent.click(screen.getByRole('button', { name: /desvincular/i }));
        const confirm = screen.getByRole('button', { name: /^desvincular cuenta$/i });
        expect(container.contains(confirm)).toBe(false);
    });

    it('la tarjeta del modal no usa max-w-{xs..xl}: el tema redefine --spacing-md (16px) y la colapsa', () => {
        mocks.perms = { isAdmin: true, isSupervisor: false };
        render(<CustomerLinkControls customer={base} />);
        fireEvent.click(screen.getByRole('button', { name: /vincular cuenta/i }));
        expect(screen.getByRole('dialog').className).not.toMatch(/\bmax-w-(xs|sm|md|lg|xl)\b/);
    });

    it('el titulo del modal deja lugar para la X de cerrar (no se pega en celular)', () => {
        mocks.perms = { isAdmin: true, isSupervisor: false };
        render(<CustomerLinkControls customer={base} />);
        fireEvent.click(screen.getByRole('button', { name: /vincular cuenta/i }));
        const heading = screen.getByRole('heading', { level: 3 });
        expect(heading.parentElement?.className).toMatch(/\bpr-(1[0-9]|[89])\b/);
    });

    it('invitado de WhatsApp: no se puede vincular', () => {
        mocks.perms = { isAdmin: true, isSupervisor: false };
        const { container } = render(<CustomerLinkControls customer={{ ...(base as object), source: 'whatsapp' } as never} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('ficha creada por la propia cuenta de tienda (auth_user_id sin linked_at): no muestra ningun boton', () => {
        const storeCreated = { ...(base as object), auth_user_id: 'u9', linked_at: null } as never;
        for (const perms of [{ isAdmin: true, isSupervisor: false }, { isAdmin: false, isSupervisor: true }]) {
            mocks.perms = perms;
            const { container, unmount } = render(<CustomerLinkControls customer={storeCreated} />);
            expect(container).toBeEmptyDOMElement();
            unmount();
        }
    });

    it('invitado de WhatsApp: tampoco para supervisor, ni aunque tenga linked_at', () => {
        mocks.perms = { isAdmin: false, isSupervisor: true };
        const guest = { ...(linked as object), source: 'whatsapp' } as never;
        const { container } = render(<CustomerLinkControls customer={guest} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('sin vinculo: solo el boton Vincular (no Desvincular); con vinculo: solo Desvincular', () => {
        mocks.perms = { isAdmin: false, isSupervisor: true };
        const { rerender } = render(<CustomerLinkControls customer={base} />);
        expect(screen.getByRole('button', { name: /vincular cuenta/i })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /desvincular/i })).toBeNull();

        rerender(<CustomerLinkControls customer={linked} />);
        expect(screen.getByRole('button', { name: /desvincular/i })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /vincular cuenta/i })).toBeNull();
    });

    it('vincular con exito: confirma en el modal, marca linked_at en el store y cierra el modal', async () => {
        mocks.perms = { isAdmin: true, isSupervisor: false };
        mocks.previewLink.mockResolvedValue({ accountFound: true, accountConfirmed: true, accountIsStaff: false, accountAlreadyLinked: false, ordersToExpose: 2, storeOrdersToMove: 0 });
        mocks.linkStoreAccount.mockResolvedValue(undefined);
        render(<CustomerLinkControls customer={base} />);
        fireEvent.click(screen.getByRole('button', { name: /vincular cuenta/i }));
        fireEvent.click(screen.getByRole('button', { name: /buscar cuenta/i }));
        fireEvent.click(await screen.findByRole('button', { name: /confirmar v[ií]nculo/i }));
        await waitFor(() => expect(mocks.linkStoreAccount).toHaveBeenCalledWith('c1', 'ana@x.com'));
        expect(mocks.updateCustomer).toHaveBeenCalledWith('c1', { linked_at: expect.any(String) });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('supervisor: cliente vinculado muestra Desvincular y pide confirmacion antes de llamar al servicio', async () => {
        mocks.perms = { isAdmin: false, isSupervisor: true };
        mocks.unlinkStoreAccount.mockResolvedValue(undefined);
        render(<CustomerLinkControls customer={linked} />);
        fireEvent.click(screen.getByRole('button', { name: /desvincular/i }));
        expect(mocks.unlinkStoreAccount).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: /^desvincular cuenta$/i }));
        await waitFor(() => expect(mocks.unlinkStoreAccount).toHaveBeenCalledWith('c1'));
        expect(mocks.updateCustomer).toHaveBeenCalledWith('c1', { auth_user_id: null, linked_at: null });
        expect(mocks.showToast).toHaveBeenCalledWith(expect.any(String), 'success');
    });

    it('error al desvincular: toast de error y el cliente no cambia', async () => {
        mocks.perms = { isAdmin: true, isSupervisor: false };
        const { CustomerLinkError } = await import('../../../../services/customerService');
        mocks.unlinkStoreAccount.mockRejectedValue(new CustomerLinkError('CL008'));
        render(<CustomerLinkControls customer={linked} />);
        fireEvent.click(screen.getByRole('button', { name: /desvincular/i }));
        fireEvent.click(screen.getByRole('button', { name: /^desvincular cuenta$/i }));
        await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(expect.any(String), 'error'));
        expect(mocks.updateCustomer).not.toHaveBeenCalled();
    });
});
