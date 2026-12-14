import { describe, it, expect, vi, beforeEach } from 'vitest';

// Cadena fluida de supabase-js: cada filtro devuelve el mismo builder y registra la llamada.
const calls: Array<[string, unknown[]]> = [];
const builder: Record<string, unknown> = {};
for (const m of ['select', 'eq', 'neq', 'not', 'in', 'order', 'limit']) {
    builder[m] = (...args: unknown[]) => { calls.push([m, args]); return builder; };
}
builder.maybeSingle = () => Promise.resolve({ data: null, error: null });

vi.mock('./authService', () => ({ supabase: { from: () => builder } }));

import { orderService } from './orderService';

describe('orderService.getLastOrderForCustomer', () => {
    beforeEach(() => { calls.length = 0; });

    it('no ofrece borradores ni pedidos cancelados/rechazados como "ultimo pedido"', async () => {
        await orderService.getLastOrderForCustomer('c-1');

        const excluded = calls
            .filter(([m]) => m === 'neq' || m === 'not')
            .map(([, args]) => JSON.stringify(args));
        const all = excluded.join(' ');
        expect(all).toContain('Draft');
        expect(all).toContain('Cancelled');
        expect(calls).toContainEqual(['eq', ['customer_id', 'c-1']]);
    });
});
