import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../../../../services/orderService', () => ({ orderService: { getRecentOrders: vi.fn() } }));

import { orderService } from '../../../../services/orderService';
import { useRecentOrders, RECENT_ORDERS_LIMIT } from './useRecentOrders';

const order = { id: 'o1', order_number: 'PED-1', created_at: '2026-12-14T15:00:00Z', status: 'Approved', total_amount: 100, customer_name: 'Alexis' };

beforeEach(() => { vi.clearAllMocks(); });

describe('useRecentOrders', () => {
    it('pide los 5 pedidos mas recientes del tenant', async () => {
        vi.mocked(orderService.getRecentOrders).mockResolvedValue([order]);
        const { result } = renderHook(() => useRecentOrders({ tenantId: 'tenant-1', enabled: true, tick: 0 }));
        await waitFor(() => expect(result.current.data).toEqual([order]));
        expect(orderService.getRecentOrders).toHaveBeenCalledWith('tenant-1', 5);
        expect(RECENT_ORDERS_LIMIT).toBe(5);
    });

    it('sin permiso no consulta', () => {
        renderHook(() => useRecentOrders({ tenantId: 'tenant-1', enabled: false, tick: 0 }));
        expect(orderService.getRecentOrders).not.toHaveBeenCalled();
    });
});
