import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('./authService', () => ({ supabase: { rpc: mocks.rpc } }));

import { orderService } from './orderService';

describe('orderService.resolveForDuplicate', () => {
    beforeEach(() => vi.clearAllMocks());

    it('llama la RPC resolve_order_for_duplicate con el id del pedido', async () => {
        mocks.rpc.mockResolvedValue({ data: [{ product_key: 'k', name: 'Manzana' }], error: null });
        const rows = await orderService.resolveForDuplicate('o-1');
        expect(mocks.rpc).toHaveBeenCalledWith('resolve_order_for_duplicate', { p_order_id: 'o-1' });
        expect(rows).toHaveLength(1);
    });

    it('devuelve [] si no hay datos y lanza si la RPC falla', async () => {
        mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
        expect(await orderService.resolveForDuplicate('o-1')).toEqual([]);
        mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
        await expect(orderService.resolveForDuplicate('o-1')).rejects.toBeTruthy();
    });
});
