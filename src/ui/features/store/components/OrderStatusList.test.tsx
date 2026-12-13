import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OrderStatusList } from './OrderStatusList';
import type { CustomerOrderStatus, MyOrder } from '../../../../services/storeService';

const BASE: MyOrder = {
    id: 'ord-1',
    orderNumber: 'PED-20261208-0002',
    status: 'Approved',
    customerStatus: 'received',
    awaitingConfirmation: false,
    total: 40,
    createdAt: '2026-12-08T18:00:00Z',
    items: [{ name: 'Pera', caliber: null, quality: null, quantity: 4, unitPrice: 10, lineTotal: 40, productKey: 'k-pera' }],
};

const rows = () => screen.getAllByRole('listitem').filter((li) => li.getAttribute('data-order'));

describe('OrderStatusList', () => {
    it('lista cada pedido con numero, estado de cliente traducido, total e items', () => {
        render(
            <OrderStatusList
                orders={[
                    BASE,
                    {
                        ...BASE,
                        id: 'ord-2',
                        orderNumber: 'PED-20261201-0001',
                        status: 'Pending',
                        awaitingConfirmation: true,
                        total: 37.5,
                        items: [
                            { name: 'Manzana Fuji', caliber: '80', quality: 'Primera', quantity: 3, unitPrice: 12.5, lineTotal: 37.5, productKey: 'k-m' },
                        ],
                    },
                ]}
            />,
        );
        const items = rows();
        expect(items).toHaveLength(2);

        const first = within(items[0]);
        expect(first.getByText('Pedido PED-20261208-0002')).toBeInTheDocument();
        expect(first.getByText('Recibido')).toBeInTheDocument();
        expect(first.queryByText('Pendiente de confirmación')).toBeNull();
        expect(first.getByText('$40.00', { selector: 'span' })).toBeInTheDocument();
        expect(first.getByText(/4 × Pera/)).toBeInTheDocument();

        const second = within(items[1]);
        expect(second.getByText('Recibido')).toBeInTheDocument();
        expect(second.getByText('Pendiente de confirmación')).toBeInTheDocument();
        expect(second.getByText('$37.50', { selector: 'span' })).toBeInTheDocument();
        expect(second.getByText(/3 × Manzana Fuji/)).toBeInTheDocument();
    });

    it.each<[CustomerOrderStatus, string]>([
        ['received', 'Recibido'],
        ['in_preparation', 'En preparación'],
        ['delivered', 'Entregado'],
        ['cancelled', 'Cancelado'],
        ['unknown', 'En proceso'],
    ])('el estado %s se muestra como "%s" (incluye En preparacion, antes roto)', (customerStatus, label) => {
        render(<OrderStatusList orders={[{ ...BASE, customerStatus }]} />);
        expect(within(rows()[0]).getByText(label)).toBeInTheDocument();
    });

    it('un estado desconocido no filtra el valor crudo', () => {
        render(<OrderStatusList orders={[{ ...BASE, status: 'Draft', customerStatus: 'unknown' }]} />);
        expect(screen.getByText('En proceso')).toBeInTheDocument();
        expect(screen.queryByText('Draft')).toBeNull();
    });

    it('key = id ?? orderNumber: dos pedidos sin id y distinto numero se renderizan los dos', () => {
        render(
            <OrderStatusList
                orders={[
                    { ...BASE, id: null, orderNumber: 'PED-X' },
                    { ...BASE, id: null, orderNumber: 'PED-Y' },
                ]}
            />,
        );
        expect(rows().map((li) => li.getAttribute('data-order'))).toEqual(['PED-X', 'PED-Y']);
    });

    it('Cancelled con motivo: muestra "Motivo: ..."; sin motivo o en otro estado no lo muestra', () => {
        render(
            <OrderStatusList
                orders={[
                    { ...BASE, orderNumber: 'PED-A', status: 'Cancelled', customerStatus: 'cancelled', rejectionReason: 'Sin stock de Pera' },
                    { ...BASE, orderNumber: 'PED-B', status: 'Cancelled', customerStatus: 'cancelled', rejectionReason: null },
                    { ...BASE, orderNumber: 'PED-C', status: 'Approved', customerStatus: 'received', rejectionReason: 'no deberia verse' },
                ]}
            />,
        );
        const [a, b, c] = rows();
        expect(within(a).getByText('Motivo: Sin stock de Pera')).toBeInTheDocument();
        expect(within(b).queryByText(/Motivo/)).toBeNull();
        expect(within(c).queryByText(/Motivo/)).toBeNull();
    });
});

describe('OrderStatusList: Repetir pedido', () => {
    const NO_KEYS: MyOrder = { ...BASE, id: 'old', orderNumber: 'PED-OLD', items: [{ ...BASE.items[0], productKey: null }] };

    it('con onReorder y items con product_key: un boton por pedido que lo invoca con ese pedido', async () => {
        const onReorder = vi.fn();
        const other: MyOrder = { ...BASE, id: 'ord-2', orderNumber: 'PED-2' };
        render(<OrderStatusList orders={[BASE, other]} onReorder={onReorder} />);
        const buttons = screen.getAllByRole('button', { name: 'Repetir pedido' });
        expect(buttons).toHaveLength(2);
        await userEvent.click(buttons[1]);
        expect(onReorder).toHaveBeenCalledTimes(1);
        expect(onReorder).toHaveBeenCalledWith(other);
    });

    it('oculto si NINGUN item trae product_key (forma vieja del RPC); visible si al menos uno lo trae', () => {
        const mixed: MyOrder = {
            ...BASE,
            id: 'mix',
            orderNumber: 'PED-MIX',
            items: [{ ...BASE.items[0], productKey: null }, { ...BASE.items[0], name: 'Uva', productKey: 'k-uva' }],
        };
        render(<OrderStatusList orders={[NO_KEYS, mixed]} onReorder={vi.fn()} />);
        const [oldRow, mixedRow] = rows();
        expect(within(oldRow).queryByRole('button', { name: 'Repetir pedido' })).toBeNull();
        expect(within(mixedRow).getByRole('button', { name: 'Repetir pedido' })).toBeInTheDocument();
    });

    it('sin onReorder no se muestra el boton aunque haya keys', () => {
        render(<OrderStatusList orders={[BASE]} />);
        expect(screen.queryByRole('button', { name: 'Repetir pedido' })).toBeNull();
    });

    it('mientras se repite un pedido, su boton queda deshabilitado y el de otros tambien (no se solapan)', () => {
        const other: MyOrder = { ...BASE, id: 'ord-2', orderNumber: 'PED-2' };
        render(<OrderStatusList orders={[BASE, other]} onReorder={vi.fn()} reorderingId="ord-1" />);
        const [first, second] = rows();
        expect(within(first).getByRole('button', { name: 'Agregando…' })).toBeDisabled();
        expect(within(second).getByRole('button', { name: 'Repetir pedido' })).toBeDisabled();
    });
});
