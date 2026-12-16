import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { i18nMock, makeDispatchOrder } from '../../dispatch/dispatchTestUtils';
import { formatMoney } from '../../../../utils/numberFormat';

vi.mock('react-i18next', () => i18nMock());
let isDesktop = true;
vi.mock('../../../../hooks/useMediaQuery', () => ({ useMediaQuery: () => isDesktop }));

const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigate }));

const actions = {
    fetchingDetailId: null as string | null,
    pdfState: 'idle' as string,
    pdfBlobUrl: null as string | null,
    pdfOrderNum: null as string | null,
    pdfCustomerName: null as string | null,
    handleViewOrder: vi.fn(),
    handleClosePDF: vi.fn(),
    handleDuplicateOrder: vi.fn(),
    confirmModal: { isOpen: false, onConfirm: vi.fn(), title: '', message: '' },
    closeConfirmModal: vi.fn(),
};
vi.mock('../../orders/hooks/useOrderActions', () => ({ useOrderActions: () => actions }));
vi.mock('../../../components/orders/PDFPreviewModal', () => ({
    PDFPreviewModal: ({ orderNumber }: { orderNumber: string }) => <div data-testid="pdf-modal">{orderNumber}</div>,
}));

import { CustomerOrderHistory } from './CustomerOrderHistory';

const orderA = makeDispatchOrder({
    id: 'oa', order_number: 'PED-1', total_amount: 190, status: 'Approved', notes: 'Entregar temprano',
    created_at: '2026-12-03T16:07:00.000Z',
    items: [{ id: 'i1', quantity: 5, name: 'Aguacate' }, { id: 'i2', quantity: 3, name: 'Limón' }],
});
const orderB = makeDispatchOrder({ id: 'ob', order_number: 'PED-2', total_amount: 50, status: 'Delivered', items: [{ id: 'i3', quantity: 2, name: 'Aguacate' }] });

const renderIt = (over: Partial<React.ComponentProps<typeof CustomerOrderHistory>> = {}) =>
    render(<CustomerOrderHistory orders={[orderA, orderB]} total={25} page={1} pageSize={10} onPageChange={vi.fn()} {...over} />);

describe('CustomerOrderHistory', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        Object.assign(actions, { pdfState: 'idle', pdfBlobUrl: null, fetchingDetailId: null });
        isDesktop = true;
    });

    it('en móvil (<lg) el menú de la fila es un bottom sheet; en escritorio un popover', () => {
        const { unmount } = renderIt();
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.history.rowMenu' })[0]);
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'popover');
        unmount();
        isDesktop = false;
        renderIt();
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.history.rowMenu' })[0]);
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'sheet');
    });

    it('la fila es accesible por teclado: Enter y Espacio abren el detalle, otras teclas no', () => {
        renderIt();
        const row = screen.getByRole('link', { name: /PED-2/ });
        expect(row).toHaveAttribute('tabindex', '0');
        fireEvent.keyDown(row, { key: 'a' });
        expect(navigate).not.toHaveBeenCalled();
        fireEvent.keyDown(row, { key: 'Enter' });
        expect(navigate).toHaveBeenCalledWith('/pedidos/ob');
        navigate.mockClear();
        fireEvent.keyDown(row, { key: ' ' });
        expect(navigate).toHaveBeenCalledWith('/pedidos/ob');
    });

    it('Enter dentro del menú de la fila no navega al detalle', () => {
        renderIt();
        const trigger = screen.getAllByRole('button', { name: 'customerProfile.history.rowMenu' })[0];
        fireEvent.keyDown(trigger, { key: 'Enter' });
        expect(navigate).not.toHaveBeenCalled();
    });

    it('muestra el total de pedidos y por fila número, fecha SV, nota, resumen, estado y total', () => {
        renderIt();
        expect(screen.getByText(/customerProfile\.history\.count\|count=25/)).toBeInTheDocument();
        const row = screen.getByText('PED-1').closest('li')!;
        expect(within(row).getByText('Entregar temprano')).toBeInTheDocument();
        expect(within(row).getByText(/customerProfile\.history\.summary\|products=2,boxes=8/)).toBeInTheDocument();
        expect(within(row).getByText(formatMoney(190, 'es'))).toBeInTheDocument();
        expect(within(row).getByText(/3 dic/)).toBeInTheDocument();
    });

    it('estado vacío cuando no hay pedidos', () => {
        renderIt({ orders: [], total: 0 });
        expect(screen.getByText('customerProfile.history.empty')).toBeInTheDocument();
    });

    it('click en la fila navega al detalle', () => {
        renderIt();
        fireEvent.click(screen.getByText('PED-2'));
        expect(navigate).toHaveBeenCalledWith('/pedidos/ob');
    });

    it('abrir el menú de la fila no navega', () => {
        renderIt();
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.history.rowMenu' })[0]);
        expect(navigate).not.toHaveBeenCalled();
        expect(screen.getByRole('menuitem', { name: 'customerProfile.history.reorder' })).toBeInTheDocument();
    });

    it('Volver a pedir duplica el pedido y al terminar va al resumen', () => {
        renderIt();
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.history.rowMenu' })[0]);
        fireEvent.click(screen.getByRole('menuitem', { name: 'customerProfile.history.reorder' }));
        expect(actions.handleDuplicateOrder).toHaveBeenCalledWith(orderA, expect.any(Function));
        actions.handleDuplicateOrder.mock.calls[0][1]();
        expect(navigate).toHaveBeenCalledWith('/resumen-pedido');
    });

    it('Ver detalle y Ver PDF desde el menú', () => {
        renderIt();
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.history.rowMenu' })[1]);
        fireEvent.click(screen.getByRole('menuitem', { name: 'customerProfile.history.viewDetail' }));
        expect(navigate).toHaveBeenCalledWith('/pedidos/ob');
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.history.rowMenu' })[1]);
        fireEvent.click(screen.getByRole('menuitem', { name: 'customerProfile.history.viewPdf' }));
        expect(actions.handleViewOrder).toHaveBeenCalledWith(orderB);
    });

    it('no ofrece ningún control de pedido recurrente', () => {
        renderIt();
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.history.rowMenu' })[0]);
        expect(screen.queryByText(/recurr/i)).not.toBeInTheDocument();
        expect(screen.getAllByRole('menuitem')).toHaveLength(3);
    });

    it('pagina de a 10: "Siguiente" pide la página 2', () => {
        const onPageChange = vi.fn();
        renderIt({ onPageChange });
        fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
        expect(onPageChange).toHaveBeenCalledWith(2);
    });

    it('con 10 o menos pedidos no muestra paginación', () => {
        renderIt({ total: 2 });
        expect(screen.queryByRole('button', { name: 'Siguiente' })).not.toBeInTheDocument();
    });

    it('muestra la vista previa del PDF cuando el hook está en previewing', () => {
        Object.assign(actions, { pdfState: 'previewing', pdfBlobUrl: 'blob:x', pdfOrderNum: 'PED-1' });
        renderIt();
        expect(screen.getByTestId('pdf-modal')).toHaveTextContent('PED-1');
    });
});
