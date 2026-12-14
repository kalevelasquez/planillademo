import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
    resolveForDuplicate: vi.fn(),
    getProductsByIds: vi.fn(),
    getLastOrderForCustomer: vi.fn(),
}));

vi.mock('../services/orderService', () => ({
    orderService: {
        resolveForDuplicate: mocks.resolveForDuplicate,
        getLastOrderForCustomer: mocks.getLastOrderForCustomer,
    },
}));

vi.mock('../services/productService', () => ({
    productService: { getProductsByIds: mocks.getProductsByIds },
}));

import { useOrderStore } from './orderStore';
import type { OrderDTO } from '../services/orderService';

const order = {
    id: 'o-1',
    customer_id: 'c-1',
    tenant_id: 't-1',
    notes: 'nota del pedido',
    discount_type: null,
    discount_amount: 0,
    customers: { id: 'c-1', business_name: 'Cliente SA', tenant_id: 't-1' },
} as unknown as OrderDTO;

const row = (over: Record<string, unknown>) => ({
    product_key: 'k',
    name: 'Manzana',
    caliber: 'C1',
    quality: 'Q1',
    quantity: 2,
    notes: null,
    resolved_product_id: null,
    current_price: null,
    ...over,
});

const liveProduct = (id: string, price: number) => ({ id, name: 'P' + id, price, available_quantity: 50 });

describe('orderStore duplicateSpecificOrder (AOD)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useOrderStore.setState({ items: {}, selectedCustomer: null, draftNotes: '', lastOrderPreview: null });
    });

    it('usa el lote resuelto (reemplazado) con el precio ACTUAL y sin descuentos de linea', async () => {
        mocks.resolveForDuplicate.mockResolvedValue([
            row({ product_key: 'a', quantity: 3, notes: 'sin golpes', resolved_product_id: 'new-lot', current_price: '12.00' }),
        ]);
        mocks.getProductsByIds.mockResolvedValue([liveProduct('new-lot', 12)]);

        const result = await useOrderStore.getState().duplicateSpecificOrder(order);

        const items = useOrderStore.getState().items;
        expect(mocks.getProductsByIds).toHaveBeenCalledWith(['new-lot']);
        expect(Object.keys(items)).toEqual(['new-lot']);
        expect(items['new-lot'].quantity).toBe(3);
        expect(items['new-lot'].unitPrice).toBe(12);
        expect(items['new-lot'].note).toBe('sin golpes');
        expect(items['new-lot'].discountType).toBeUndefined();
        expect(items['new-lot'].discountValue).toBeUndefined();
        expect(result).toEqual({ addedCount: 1, skipped: [] });
        expect(useOrderStore.getState().draftNotes).toBe('nota del pedido');
    });

    it('sin cliente visible (RLS de clientes): falla con mensaje claro y NO toca el borrador', async () => {
        const hidden = { ...(order as object), customers: null } as unknown as OrderDTO;
        useOrderStore.setState({ items: {}, selectedCustomer: null, draftNotes: 'previo' });

        await expect(useOrderStore.getState().duplicateSpecificOrder(hidden)).rejects.toThrow(/cliente/i);

        expect(mocks.resolveForDuplicate).not.toHaveBeenCalled();
        expect(useOrderStore.getState().items).toEqual({});
        expect(useOrderStore.getState().draftNotes).toBe('previo');
    });

    it('sin join de cliente pero con ese mismo cliente ya seleccionado: duplica igual', async () => {
        const noJoin = { ...(order as object), customers: null } as unknown as OrderDTO;
        useOrderStore.setState({ selectedCustomer: { id: 'c-1', business_name: 'Cliente SA' } as never });
        mocks.resolveForDuplicate.mockResolvedValue([row({ resolved_product_id: 'p1', current_price: 10 })]);
        mocks.getProductsByIds.mockResolvedValue([liveProduct('p1', 10)]);

        const result = await useOrderStore.getState().duplicateSpecificOrder(noJoin);

        expect(result.addedCount).toBe(1);
        expect(useOrderStore.getState().selectedCustomer?.id).toBe('c-1');
    });

    it('informa los omitidos (producto ya no existe) y agrega el resto', async () => {
        mocks.resolveForDuplicate.mockResolvedValue([
            row({ product_key: 'a', resolved_product_id: 'p1', current_price: 10 }),
            row({ product_key: 'b', resolved_product_id: 'p2', current_price: 5 }),
            row({ product_key: 'c', name: 'Kiwi', caliber: 'C9', quality: 'Q2', resolved_product_id: null }),
        ]);
        mocks.getProductsByIds.mockResolvedValue([liveProduct('p1', 10), liveProduct('p2', 5)]);

        const result = await useOrderStore.getState().duplicateSpecificOrder(order);

        expect(Object.keys(useOrderStore.getState().items).sort()).toEqual(['p1', 'p2']);
        expect(result.addedCount).toBe(2);
        expect(result.skipped).toEqual([{ name: 'Kiwi', caliber: 'C9', quality: 'Q2' }]);
    });

    it('tambien omite si el lote resuelto no se pudo cargar', async () => {
        mocks.resolveForDuplicate.mockResolvedValue([
            row({ product_key: 'a', resolved_product_id: 'p1', current_price: 10 }),
            row({ product_key: 'b', name: 'Pera', resolved_product_id: 'gone', current_price: 5 }),
        ]);
        mocks.getProductsByIds.mockResolvedValue([liveProduct('p1', 10)]);

        const result = await useOrderStore.getState().duplicateSpecificOrder(order);

        expect(result.addedCount).toBe(1);
        expect(result.skipped.map(s => s.name)).toEqual(['Pera']);
    });

    it('ninguno disponible: no toca el borrador y devuelve la lista completa', async () => {
        useOrderStore.setState({ items: { keep: { product: liveProduct('keep', 1) as never, quantity: 1 } } });
        mocks.resolveForDuplicate.mockResolvedValue([
            row({ product_key: 'a', name: 'Uva' }),
            row({ product_key: 'b', name: 'Mango' }),
        ]);

        const result = await useOrderStore.getState().duplicateSpecificOrder(order);

        expect(mocks.getProductsByIds).not.toHaveBeenCalled();
        expect(result.addedCount).toBe(0);
        expect(result.skipped.map(s => s.name)).toEqual(['Uva', 'Mango']);
        expect(Object.keys(useOrderStore.getState().items)).toEqual(['keep']);
        expect(useOrderStore.getState().selectedCustomer).toBeNull();
    });

    it('duplicateLastOrder propaga el resultado', async () => {
        mocks.resolveForDuplicate.mockResolvedValue([row({ name: 'Uva' })]);
        useOrderStore.setState({ lastOrderPreview: order });

        const result = await useOrderStore.getState().duplicateLastOrder();

        expect(result?.skipped).toHaveLength(1);
        expect(useOrderStore.getState().lastOrderPreview).toBeNull();
    });
});
