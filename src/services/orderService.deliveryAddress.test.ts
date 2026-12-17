import { describe, it, expect, vi, beforeEach } from 'vitest';

const state: { selects: string[] } = { selects: [] };

vi.mock('./authService', () => ({
    supabase: {
        from: () => {
            const b: Record<string, unknown> = {};
            b.select = (cols: string) => { state.selects.push(cols); return b; };
            b.eq = () => b;
            b.maybeSingle = () => Promise.resolve({ data: { id: 'o1' }, error: null });
            return b;
        },
    },
}));
vi.mock('../utils/logger', () => ({ Logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { DISPATCH_SELECT, ORDER_LIST_SELECT, ORDER_WITH_ITEMS_SELECT, orderService } from './orderService';

describe('delivery_address in order selects (whatsapp-bot-2b)', () => {
    beforeEach(() => { state.selects = []; });

    it('ORDER_LIST_SELECT (and derived selects) include the per-order delivery_address', () => {
        expect(ORDER_LIST_SELECT).toContain('delivery_address');
        expect(ORDER_WITH_ITEMS_SELECT).toContain('delivery_address');
    });

    it('DISPATCH_SELECT includes delivery_address', () => {
        expect(DISPATCH_SELECT).toContain('delivery_address');
    });

    it('getOrderById selects delivery_address', async () => {
        await orderService.getOrderById('o1');
        expect(state.selects[0]).toContain('delivery_address');
    });
});
