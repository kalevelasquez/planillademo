import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../../services/storeService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../services/storeService')>()),
    getStoreWhatsapp: mocks.get,
}));

import { useStoreWhatsapp } from './useStoreWhatsapp';

beforeEach(() => vi.clearAllMocks());

describe('useStoreWhatsapp', () => {
    it('arranca en null y expone el numero cuando llega', async () => {
        mocks.get.mockResolvedValue('50377777777');
        const { result } = renderHook(() => useStoreWhatsapp());
        expect(result.current).toBeNull();
        await waitFor(() => expect(result.current).toBe('50377777777'));
    });

    it('sin numero o con rechazo se queda en null (boton oculto)', async () => {
        mocks.get.mockResolvedValue(null);
        const a = renderHook(() => useStoreWhatsapp());
        await waitFor(() => expect(mocks.get).toHaveBeenCalled());
        expect(a.result.current).toBeNull();

        mocks.get.mockRejectedValue(new Error('x'));
        const b = renderHook(() => useStoreWhatsapp());
        await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
        expect(b.result.current).toBeNull();
    });
});
