import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { PendingOrdersTable, type OrdersTableProps } from './PendingOrdersTable';
import { ALL_PERMS, NOW, makeItem, makeOrder } from './orderListFixtures';

const web = makeOrder({ id: 'w1', order_number: 'PED-W1' });
const legacy = makeOrder({ id: 'l1', order_number: 'PED-L1', origin: 'interno', channel: null, creator: { full_name: 'Vendedor Uno' } });

const setup = (over: Partial<OrdersTableProps> = {}) => {
    const handlers = {
        onToggleSelect: vi.fn(), onToggleAll: vi.fn(), onToggleExpand: vi.fn(), onAction: vi.fn(),
    };
    const props: OrdersTableProps = {
        orders: [web, legacy], now: NOW, ...ALL_PERMS,
        selectedIds: new Set<string>(), expandedId: null, ...handlers, ...over,
    };
    return { ...render(<PendingOrdersTable {...props} />), ...handlers };
};
const rowOf = (n: string) => screen.getByText(n).closest('tr') as HTMLElement;

describe('PendingOrdersTable', () => {
    it('renders the Por aprobar columns', () => {
        setup();
        for (const h of ['Cliente', 'Canal', 'Vendedor', 'Esperando', 'Disponibilidad', 'Pago', 'Entrega']) {
            expect(screen.getByRole('columnheader', { name: h })).toBeInTheDocument();
        }
    });

    it('row cells: channel chip, seller/unassigned, waiting, availability, payment, delivery', () => {
        setup();
        const w = within(rowOf('PED-W1'));
        expect(w.getByText('Tienda Ana')).toBeInTheDocument();
        expect(w.getByText('Web')).toBeInTheDocument();
        expect(w.getByText('Sin asignar')).toBeInTheDocument();
        expect(w.getByText('2 h')).toBeInTheDocument();
        expect(w.getByText('Todo disponible')).toBeInTheDocument();
        expect(w.getByText('Contra entrega')).toBeInTheDocument();
        expect(w.getByText(/Calle 1 #2/)).toBeInTheDocument();
        const l = within(rowOf('PED-L1'));
        expect(l.getByText('Interno')).toBeInTheDocument();
        expect(l.getByText('Vendedor Uno')).toBeInTheDocument();
        expect(l.queryByText('Contra entrega')).not.toBeInTheDocument();
    });

    it('marks overdue waiting (>= 1 day) with an alert and the whatsapp channel', () => {
        setup({ orders: [makeOrder({ id: 'x', order_number: 'PED-X', created_at: '2025-12-30T12:00:00Z', channel: 'whatsapp' })] });
        const r = within(rowOf('PED-X'));
        expect(r.getByText('2 días')).toBeInTheDocument();
        expect(r.getByTitle('Lleva más de un día esperando')).toBeInTheDocument();
        expect(r.getByText('WhatsApp')).toBeInTheDocument();
    });

    it('availability shows missing products count with plural', () => {
        setup({ orders: [makeOrder({ id: 'x', order_number: 'PED-X', order_items: [makeItem('a', 'p1', 9, 2), makeItem('b', 'p2', 9, 2)] })] });
        expect(screen.getByText('Faltan 2 productos')).toBeInTheDocument();
    });

    it('selection checkboxes on every Pending row (web and legacy) and only with canApprove', () => {
        const { unmount } = setup();
        expect(within(rowOf('PED-W1')).getByRole('checkbox')).toBeInTheDocument();
        expect(within(rowOf('PED-L1')).getByRole('checkbox')).toBeInTheDocument();
        unmount();
        setup({ canApprove: false });
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    });

    it('row checkbox toggles selection; header is indeterminate/checked and selects all selectable', () => {
        const second = makeOrder({ id: 'w2', order_number: 'PED-W2' });
        const { onToggleSelect, onToggleAll, rerender } = setup({ orders: [web, second], selectedIds: new Set(['w1']) });
        fireEvent.click(within(rowOf('PED-W2')).getByRole('checkbox'));
        expect(onToggleSelect).toHaveBeenCalledWith('w2');
        const header = screen.getByRole('checkbox', { name: 'Seleccionar todos los pedidos' }) as HTMLInputElement;
        expect(header.indeterminate).toBe(true);
        fireEvent.click(header);
        expect(onToggleAll).toHaveBeenCalledWith(true);
        rerender(
            <PendingOrdersTable orders={[web, second]} now={NOW} {...ALL_PERMS} selectedIds={new Set(['w1', 'w2'])}
                expandedId={null} onToggleSelect={onToggleSelect} onToggleAll={onToggleAll} onToggleExpand={vi.fn()} onAction={vi.fn()} />
        );
        const all = screen.getByRole('checkbox', { name: 'Seleccionar todos los pedidos' }) as HTMLInputElement;
        expect(all.checked).toBe(true);
        fireEvent.click(all);
        expect(onToggleAll).toHaveBeenLastCalledWith(false);
    });

    it('expand button toggles and the expanded row shows the items', () => {
        const { onToggleExpand, rerender } = setup();
        fireEvent.click(screen.getByRole('button', { name: 'Ver productos del pedido PED-W1' }));
        expect(onToggleExpand).toHaveBeenCalledWith('w1');
        rerender(
            <PendingOrdersTable orders={[web, legacy]} now={NOW} {...ALL_PERMS} selectedIds={new Set()} expandedId="w1"
                onToggleSelect={vi.fn()} onToggleAll={vi.fn()} onToggleExpand={onToggleExpand} onAction={vi.fn()} />
        );
        const btn = screen.getByRole('button', { name: 'Ocultar productos del pedido PED-W1' });
        expect(btn).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByText('Mango p1')).toBeInTheDocument();
    });

    it('row menu follows getOrderRowActions and dispatches onAction', () => {
        const { onAction } = setup();
        fireEvent.click(within(rowOf('PED-W1')).getByRole('button', { name: 'Acciones del pedido' }));
        const items = screen.getAllByRole('menuitem').map(i => i.textContent);
        expect(items).toEqual(['Aprobar', 'Asignar vendedor', 'Ver detalle', 'Escribir por WhatsApp', 'Rechazar']);
        fireEvent.click(screen.getByRole('menuitem', { name: 'Ver detalle' }));
        expect(onAction).toHaveBeenCalledWith('viewDetail', web);
    });

    it('legacy Pending: Aprobar is disabled with the reason', () => {
        setup();
        fireEvent.click(within(rowOf('PED-L1')).getByRole('button', { name: 'Acciones del pedido' }));
        const approve = screen.getByRole('menuitem', { name: /Aprobar/ });
        expect(approve).toHaveAttribute('aria-disabled', 'true');
        expect(approve.getAttribute('title')).toContain('Pedido interno pendiente');
    });
});
