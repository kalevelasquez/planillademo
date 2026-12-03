import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
    list: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
    toast: vi.fn(),
    access: { canApprove: true, isLoading: false },
}));

vi.mock('../../../services/orderService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/orderService')>()),
    orderService: {
        listPendingWebOrders: mocks.list,
        approveWebOrder: mocks.approve,
        rejectWebOrder: mocks.reject,
    },
}));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('../../../hooks/useCanApproveOrders', () => ({ useOrderApproval: () => mocks.access }));

import { WebOrdersInbox } from './WebOrdersInbox';
import { WebOrderError } from '../../../services/orderService';

const ORDER = (id: string, n: string) => ({
    id, orderNumber: n, createdAt: '2026-12-02T10:00:00Z', notes: 'entregar temprano', subtotal: 10, totalAmount: 10,
    customer: { id: 'c', name: 'Ana', businessName: 'Tienda Ana', phone: '7000', email: 'a@a.com', address: 'Calle 1', department: 'SS', municipality: 'SS' },
    items: [{ id: 'i', productId: 'p', name: 'Pera', caliber: '1', quality: 'A', lot: 'L1', quantity: 2, unitPrice: 5, totalPrice: 10, availableQuantity: 7 }],
});

const renderInbox = () =>
    render(
        <MemoryRouter initialEntries={['/pedidos/web']}>
            <Routes>
                <Route path="/pedidos/web" element={<WebOrdersInbox />} />
                <Route path="/pedidos" element={<div>LISTA PEDIDOS</div>} />
            </Routes>
        </MemoryRouter>,
    );

beforeEach(() => {
    vi.clearAllMocks();
    mocks.access.canApprove = true;
    mocks.access.isLoading = false;
});

describe('WebOrdersInbox - guard', () => {
    it('sin can_approve redirige a /pedidos y no consulta la bandeja', async () => {
        mocks.access.canApprove = false;
        renderInbox();
        expect(await screen.findByText('LISTA PEDIDOS')).toBeInTheDocument();
        expect(mocks.list).not.toHaveBeenCalled();
    });

    it('mientras carga el permiso no redirige ni consulta', () => {
        mocks.access.canApprove = false;
        mocks.access.isLoading = true;
        renderInbox();
        expect(screen.queryByText('LISTA PEDIDOS')).not.toBeInTheDocument();
        expect(mocks.list).not.toHaveBeenCalled();
    });
});

describe('WebOrdersInbox - listado', () => {
    it('muestra pedidos con cliente, items y lote', async () => {
        mocks.list.mockResolvedValue([ORDER('o1', 'PED-1')]);
        renderInbox();
        expect(await screen.findByText('PED-1')).toBeInTheDocument();
        expect(screen.getByText('Tienda Ana')).toBeInTheDocument();
        expect(screen.getByText(/Pera/)).toBeInTheDocument();
        expect(screen.getByText(/L1/)).toBeInTheDocument();
    });

    it('muestra el telefono formateado (+503 XXXX-XXXX), no el valor crudo de la DB', async () => {
        const o = ORDER('o1', 'PED-1');
        mocks.list.mockResolvedValue([{ ...o, customer: { ...o.customer, phone: '50370000001' } }]);
        renderInbox();
        expect(await screen.findByText('+503 7000-0001')).toBeInTheDocument();
        expect(screen.queryByText('50370000001')).not.toBeInTheDocument();
    });

    it('vacio: mensaje', async () => {
        mocks.list.mockResolvedValue([]);
        renderInbox();
        expect(await screen.findByText('No hay pedidos web pendientes.')).toBeInTheDocument();
    });

    it('error al cargar: alerta traducida y reintentar', async () => {
        mocks.list.mockRejectedValueOnce(new WebOrderError('generic', 'orders.web.errors.generic'));
        renderInbox();
        expect(await screen.findByRole('alert')).toHaveTextContent('Ocurrió un error inesperado');
        mocks.list.mockResolvedValueOnce([ORDER('o1', 'PED-1')]);
        await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(await screen.findByText('PED-1')).toBeInTheDocument();
    });
});

describe('WebOrdersInbox - aprobar', () => {
    it('confirma, llama approve y refresca la lista', async () => {
        mocks.list.mockResolvedValueOnce([ORDER('o1', 'PED-1')]).mockResolvedValueOnce([]);
        mocks.approve.mockResolvedValue('PED-1');
        renderInbox();
        await userEvent.click(await screen.findByRole('button', { name: 'Aprobar' }));
        expect(mocks.approve).not.toHaveBeenCalled(); // pide confirmacion primero
        expect(screen.getByText('¿Aprobar pedido PED-1?')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(mocks.approve).toHaveBeenCalledWith('o1'));
        expect(await screen.findByText('No hay pedidos web pendientes.')).toBeInTheDocument();
        expect(mocks.toast).toHaveBeenCalledWith('Pedido PED-1 aprobado.', 'success');
    });

    it('stock insuficiente: muestra el detalle del servidor con claridad y NO cierra ni refresca', async () => {
        mocks.list.mockResolvedValue([ORDER('o1', 'PED-1')]);
        mocks.approve.mockRejectedValue(new WebOrderError('insufficient_stock', 'orders.web.insufficientStock', 'Pera lote L1: pedido 9, disponible 2'));
        renderInbox();
        await userEvent.click(await screen.findByRole('button', { name: 'Aprobar' }));
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Stock insuficiente para aprobar el pedido');
        expect(alert).toHaveTextContent('Pera lote L1: pedido 9, disponible 2');
        expect(mocks.list).toHaveBeenCalledTimes(1);
    });

    it('ya procesado (WA001): muestra el error y refresca la lista', async () => {
        mocks.list.mockResolvedValueOnce([ORDER('o1', 'PED-1')]).mockResolvedValueOnce([]);
        mocks.approve.mockRejectedValue(new WebOrderError('invalid_status', 'orders.web.errors.invalid_status'));
        renderInbox();
        await userEvent.click(await screen.findByRole('button', { name: 'Aprobar' }));
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('El pedido ya fue aprobado o rechazado.');
        await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
    });
});

describe('WebOrdersInbox - rechazar', () => {
    const openReject = async () => {
        await userEvent.click(await screen.findByRole('button', { name: 'Rechazar' }));
    };

    it('motivo en blanco: NO llama al servicio y muestra validacion', async () => {
        mocks.list.mockResolvedValue([ORDER('o1', 'PED-1')]);
        renderInbox();
        await openReject();
        await userEvent.type(screen.getByLabelText('Motivo del rechazo'), '   ');
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(mocks.reject).not.toHaveBeenCalled();
        expect(screen.getByRole('alert')).toHaveTextContent('El motivo es obligatorio.');
    });

    it('el error de validacion se limpia al escribir un motivo valido y reaparece si vuelve a quedar en blanco', async () => {
        mocks.list.mockResolvedValue([ORDER('o1', 'PED-1')]);
        mocks.reject.mockResolvedValue(undefined);
        renderInbox();
        await openReject();
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(screen.getByRole('alert')).toHaveTextContent('El motivo es obligatorio.');

        await userEvent.type(screen.getByLabelText('Motivo del rechazo'), 'Sin stock');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();

        await userEvent.clear(screen.getByLabelText('Motivo del rechazo'));
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(screen.getByRole('alert')).toHaveTextContent('El motivo es obligatorio.');
        expect(mocks.reject).not.toHaveBeenCalled();
    });

    it('con motivo: llama reject con id y motivo, y refresca', async () => {
        mocks.list.mockResolvedValueOnce([ORDER('o1', 'PED-1')]).mockResolvedValueOnce([]);
        mocks.reject.mockResolvedValue(undefined);
        renderInbox();
        await openReject();
        await userEvent.type(screen.getByLabelText('Motivo del rechazo'), 'Sin stock');
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(mocks.reject).toHaveBeenCalledWith('o1', 'Sin stock'));
        expect(await screen.findByText('No hay pedidos web pendientes.')).toBeInTheDocument();
        expect(mocks.toast).toHaveBeenCalledWith('Pedido PED-1 rechazado.', 'success');
    });

    it('cancelar el modal no llama a nada', async () => {
        mocks.list.mockResolvedValue([ORDER('o1', 'PED-1')]);
        renderInbox();
        await openReject();
        const dialogBtn = within(document.body).getByRole('button', { name: 'Cancelar' });
        await userEvent.click(dialogBtn);
        expect(mocks.reject).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('Motivo del rechazo')).not.toBeInTheDocument();
    });
});

describe('WebOrdersInbox - canal WhatsApp (E4.2)', () => {
    const WA = (id: string, n: string, source: 'whatsapp' | null) => {
        const base = ORDER(id, n);
        return { ...base, channel: 'whatsapp' as const, customer: { ...base.customer, source } };
    };

    it('pedido de invitado (channel y source whatsapp): chip WhatsApp y aviso de confirmar con el cliente', async () => {
        mocks.list.mockResolvedValue([WA('o1', 'PED-1', 'whatsapp')]);
        renderInbox();
        await screen.findByText('PED-1');
        expect(screen.getByTestId('channel-chip-whatsapp')).toHaveTextContent('WhatsApp');
        expect(screen.getByText('Confirmá con el cliente por WhatsApp antes de aprobar.')).toBeInTheDocument();
    });

    it('pedido por WhatsApp de un cliente con cuenta (source null): chip SIN aviso', async () => {
        mocks.list.mockResolvedValue([WA('o1', 'PED-1', null)]);
        renderInbox();
        await screen.findByText('PED-1');
        expect(screen.getByTestId('channel-chip-whatsapp')).toBeInTheDocument();
        expect(screen.queryByText(/Confirmá con el cliente por WhatsApp/)).not.toBeInTheDocument();
    });

    it('pedido de tienda: ni chip ni aviso', async () => {
        mocks.list.mockResolvedValue([{ ...ORDER('o1', 'PED-1'), channel: 'tienda', customer: { ...ORDER('o1', 'PED-1').customer, source: null } }]);
        renderInbox();
        await screen.findByText('PED-1');
        expect(screen.queryByTestId('channel-chip-whatsapp')).not.toBeInTheDocument();
        expect(screen.queryByText(/Confirmá con el cliente por WhatsApp/)).not.toBeInTheDocument();
    });

    it('aprobar y rechazar siguen igual en un pedido de invitado', async () => {
        mocks.list.mockResolvedValueOnce([WA('o1', 'PED-1', 'whatsapp')]).mockResolvedValueOnce([]);
        mocks.approve.mockResolvedValue('PED-1');
        renderInbox();
        expect(await screen.findByRole('button', { name: 'Rechazar' })).toBeEnabled();
        await userEvent.click(screen.getByRole('button', { name: 'Aprobar' }));
        expect(screen.getByText('¿Aprobar pedido PED-1?')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(mocks.approve).toHaveBeenCalledWith('o1'));
    });
});
