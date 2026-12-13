import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ byKeys: vi.fn() }));
vi.mock('../../../../services/storeService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/storeService')>()),
    getProductsByKeys: mocks.byKeys,
}));

import { useReorder } from './useReorder';
import { useCartStore } from '../../../../store/cartStore';
import type { MyOrder, MyOrderItem, StoreProduct } from '../../../../services/storeService';

const item = (key: string | null, name: string, quantity: number, unitPrice = 1): MyOrderItem => ({
    name,
    caliber: null,
    quality: null,
    quantity,
    unitPrice,
    lineTotal: unitPrice * quantity,
    productKey: key,
});

const order = (items: MyOrderItem[], over: Partial<MyOrder> = {}): MyOrder => ({
    id: 'o-1',
    orderNumber: 'PED-1',
    status: 'Approved',
    customerStatus: 'received',
    awaitingConfirmation: false,
    total: 99,
    createdAt: '2026-12-08T18:00:00Z',
    items,
    ...over,
});

const prod = (key: string, name: string, price: number, availability: StoreProduct['availability'] = 'Disponible'): StoreProduct => ({
    productKey: key,
    name,
    caliber: null,
    quality: null,
    price,
    imageUrl: null,
    availability,
});

const run = async (o: MyOrder) => {
    const { result } = renderHook(() => useReorder());
    let outcome!: Awaited<ReturnType<typeof result.current.reorder>>;
    await act(async () => {
        outcome = await result.current.reorder(o);
    });
    return outcome;
};

beforeEach(() => {
    vi.clearAllMocks();
    useCartStore.getState().clear();
    localStorage.clear();
});

describe('useReorder', () => {
    it('todo disponible: agrega las 3 lineas con cantidad original y PRECIO ACTUAL (no el historico)', async () => {
        mocks.byKeys.mockResolvedValue([prod('a', 'Manzana', 9.5), prod('b', 'Pera', 3), prod('c', 'Uva', 4)]);
        const outcome = await run(order([item('a', 'Manzana', 3, 1), item('b', 'Pera', 2, 1), item('c', 'Uva', 5, 1)]));

        expect(mocks.byKeys).toHaveBeenCalledTimes(1);
        expect(mocks.byKeys).toHaveBeenCalledWith(['a', 'b', 'c']);
        const items = useCartStore.getState().items;
        expect(items.map((i) => [i.productKey, i.qty, i.price])).toEqual([
            ['a', 3, 9.5],
            ['b', 2, 3],
            ['c', 5, 4],
        ]);
        expect(outcome).toEqual({ addedCount: 3, unavailable: [], overLimit: [] });
    });

    it('carrito con 2 de A y pedido con 3 de A: queda en 5 (suma)', async () => {
        useCartStore.getState().add(prod('a', 'Manzana', 9.5), 2);
        mocks.byKeys.mockResolvedValue([prod('a', 'Manzana', 9.5)]);
        const outcome = await run(order([item('a', 'Manzana', 3)]));
        expect(useCartStore.getState().items).toHaveLength(1);
        expect(useCartStore.getState().items[0].qty).toBe(5);
        expect(outcome.addedCount).toBe(1);
    });

    it('parcialmente disponible: agota/ausente/renombrado quedan como no disponibles por nombre', async () => {
        // 'b' agotado, 'c' ausente del catalogo (renombrado en Excel), 'a' disponible
        mocks.byKeys.mockResolvedValue([prod('a', 'Manzana', 9.5), prod('b', 'Pera', 3, 'Agotado')]);
        const outcome = await run(order([item('a', 'Manzana', 1), item('b', 'Pera', 2), item('c', 'Uva vieja', 4)]));
        expect(useCartStore.getState().items.map((i) => i.productKey)).toEqual(['a']);
        expect(outcome).toEqual({ addedCount: 1, unavailable: ['Pera', 'Uva vieja'], overLimit: [] });
    });

    it('nada disponible: el carrito no cambia y se informa la lista completa', async () => {
        useCartStore.getState().add(prod('z', 'Existente', 1), 2);
        mocks.byKeys.mockResolvedValue([]);
        const outcome = await run(order([item('a', 'Manzana', 1), item('b', 'Pera', 2)]));
        expect(useCartStore.getState().items.map((i) => [i.productKey, i.qty])).toEqual([['z', 2]]);
        expect(outcome).toEqual({ addedCount: 0, unavailable: ['Manzana', 'Pera'], overLimit: [] });
    });

    it('item sin product_key (RPC viejo) cuenta como no disponible y no se consulta', async () => {
        mocks.byKeys.mockResolvedValue([prod('a', 'Manzana', 9.5)]);
        const outcome = await run(order([item('a', 'Manzana', 1), item(null, 'Sin clave', 1)]));
        expect(mocks.byKeys).toHaveBeenCalledWith(['a']);
        expect(outcome).toEqual({ addedCount: 1, unavailable: ['Sin clave'], overLimit: [] });
    });

    it('pedido de staff con descuentos: usa cantidades del pedido y precios actuales, nunca totales historicos', async () => {
        mocks.byKeys.mockResolvedValue([prod('a', 'Manzana', 12)]);
        // unitPrice historico = 6 (descuento), lineTotal = 60
        await run(order([item('a', 'Manzana', 10, 6)], { total: 60 }));
        expect(useCartStore.getState().items[0]).toMatchObject({ qty: 10, price: 12 });
    });

    it('carrito casi lleno: entran 2 y los 3 restantes se informan como overLimit por nombre', async () => {
        for (let i = 0; i < 28; i++) useCartStore.getState().add(prod(`s${i}`, `S${i}`, 1));
        const keys = ['a', 'b', 'c', 'd', 'e'];
        mocks.byKeys.mockResolvedValue(keys.map((k) => prod(k, k.toUpperCase(), 1)));
        const outcome = await run(order(keys.map((k) => item(k, k.toUpperCase(), 1))));
        expect(useCartStore.getState().items).toHaveLength(30);
        expect(outcome).toEqual({ addedCount: 2, unavailable: [], overLimit: ['C', 'D', 'E'] });
    });

    it('pedido con mas de 30 keys: consulta en lotes de a 30 y respeta el tope', async () => {
        const keys = Array.from({ length: 35 }, (_, i) => `k${i}`);
        mocks.byKeys.mockImplementation(async (ks: string[]) => ks.map((k) => prod(k, k, 1)));
        const outcome = await run(order(keys.map((k) => item(k, k, 1))));
        expect(mocks.byKeys).toHaveBeenCalledTimes(2);
        expect((mocks.byKeys.mock.calls[0][0] as string[]).length).toBe(30);
        expect((mocks.byKeys.mock.calls[1][0] as string[]).length).toBe(5);
        expect(useCartStore.getState().items).toHaveLength(30);
        expect(outcome.addedCount).toBe(30);
        expect(outcome.overLimit).toEqual(['k30', 'k31', 'k32', 'k33', 'k34']);
    });

    it('si el catalogo falla, propaga el error y no toca el carrito; pending vuelve a false', async () => {
        mocks.byKeys.mockRejectedValue(new Error('boom'));
        const { result } = renderHook(() => useReorder());
        await act(async () => {
            await expect(result.current.reorder(order([item('a', 'Manzana', 1)]))).rejects.toThrow('boom');
        });
        expect(useCartStore.getState().items).toEqual([]);
        expect(result.current.pending).toBe(false);
    });
});
