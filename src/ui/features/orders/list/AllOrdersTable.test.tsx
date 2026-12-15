import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import i18n from '../../../../config/i18n';
import { AllOrdersTable } from './AllOrdersTable';
import type { OrdersTableProps } from './PendingOrdersTable';
import { ALL_PERMS, NOW, makeOrder } from './orderListFixtures';

const approved = makeOrder({ id: 'a1', order_number: 'PED-A1', status: 'Approved', origin: 'interno', channel: null, total_amount: 40, creator: { full_name: 'Vendedor Uno' } });
const pendingWeb = makeOrder({ id: 'w1', order_number: 'PED-W1' });

const setup = (over: Partial<OrdersTableProps> = {}) => {
    const handlers = { onToggleSelect: vi.fn(), onToggleAll: vi.fn(), onToggleExpand: vi.fn(), onAction: vi.fn() };
    render(
        <AllOrdersTable orders={[approved, pendingWeb]} now={NOW} {...ALL_PERMS}
            selectedIds={new Set<string>()} expandedId={null} {...handlers} {...over} />
    );
    return handlers;
};
const rowOf = (n: string) => screen.getByText(n).closest('tr') as HTMLElement;

describe('AllOrdersTable', () => {
    it('renders Estado, Total and Fecha columns (no availability/payment)', () => {
        setup();
        for (const h of ['Pedido', 'Cliente', 'Canal', 'Vendedor', 'Estado', 'Total', 'Fecha']) {
            expect(screen.getByRole('columnheader', { name: h })).toBeInTheDocument();
        }
        expect(screen.queryByRole('columnheader', { name: 'Disponibilidad' })).not.toBeInTheDocument();
    });

    it('shows the status badge, total and seller', () => {
        setup();
        const r = within(rowOf('PED-A1'));
        expect(r.getByText(i18n.t('status.approved'))).toBeInTheDocument();
        expect(r.getByText('$40.00')).toBeInTheDocument();
        expect(r.getByText('Vendedor Uno')).toBeInTheDocument();
        expect(within(rowOf('PED-W1')).getByText(i18n.t('status.pending'))).toBeInTheDocument();
    });

    it('assignable rows (Pending web, Approved) are selectable with canApprove', () => {
        setup();
        expect(within(rowOf('PED-W1')).getByRole('checkbox')).toBeInTheDocument();
        expect(within(rowOf('PED-A1')).getByRole('checkbox')).toBeInTheDocument();
    });

    it('non-assignable rows (Delivered) and any row without canApprove have no checkbox', () => {
        const delivered = makeOrder({ id: 'd1', order_number: 'PED-D1', status: 'Delivered', origin: 'interno', channel: null });
        setup({ orders: [approved, delivered] });
        expect(within(rowOf('PED-A1')).getByRole('checkbox')).toBeInTheDocument();
        expect(within(rowOf('PED-D1')).queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('row menu for Approved starts with the next step and dispatches onAction', () => {
        const { onAction } = setup();
        fireEvent.click(within(rowOf('PED-A1')).getByRole('button', { name: 'Acciones del pedido' }));
        expect(screen.getAllByRole('menuitem')[0]).toHaveTextContent('Enviar a preparación');
        fireEvent.click(screen.getByRole('menuitem', { name: 'Ver PDF' }));
        expect(onAction).toHaveBeenCalledWith('viewPdf', approved);
    });

    it('has no expand affordance (items are only loaded in Por aprobar)', () => {
        setup();
        expect(screen.queryByRole('button', { name: /Ver productos del pedido/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Ocultar productos/ })).not.toBeInTheDocument();
        expect(screen.getByText('PED-A1')).toBeInTheDocument();
    });
});
