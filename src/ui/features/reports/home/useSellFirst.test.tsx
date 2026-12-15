import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../../../../services/productService', () => ({ productService: { getOldestLots: vi.fn() } }));

import { productService } from '../../../../services/productService';
import { useSellFirst, SELL_FIRST_LIMIT } from './useSellFirst';

const lot = { id: 'l1', name: 'Aguacate', caliber: null, quality: null, image_url: null, available_quantity: 10, entry_date: '2026-11-01' };

beforeEach(() => { vi.clearAllMocks(); });

describe('useSellFirst', () => {
    it('pide los 4 lotes mas antiguos y expone los datos', async () => {
        vi.mocked(productService.getOldestLots).mockResolvedValue([lot]);
        const { result } = renderHook(() => useSellFirst({ enabled: true, tick: 0 }));
        await waitFor(() => expect(result.current.data).toEqual([lot]));
        expect(productService.getOldestLots).toHaveBeenCalledWith(4);
        expect(SELL_FIRST_LIMIT).toBe(4);
    });

    it('sin permiso (enabled=false) no consulta', () => {
        renderHook(() => useSellFirst({ enabled: false, tick: 0 }));
        expect(productService.getOldestLots).not.toHaveBeenCalled();
    });
});
