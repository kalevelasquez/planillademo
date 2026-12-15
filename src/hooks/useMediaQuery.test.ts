import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useMediaQuery } from './useMediaQuery';

const original = window.matchMedia;
afterEach(() => { window.matchMedia = original; });

const stub = (matches: boolean) => {
    const listeners = new Set<() => void>();
    const state = { matches };
    window.matchMedia = vi.fn().mockImplementation(() => ({
        get matches() { return state.matches; },
        addEventListener: (_: string, cb: () => void) => listeners.add(cb),
        removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
    })) as unknown as typeof window.matchMedia;
    return { flip: (next: boolean) => { state.matches = next; listeners.forEach(cb => cb()); } };
};

describe('useMediaQuery', () => {
    it('returns false when matchMedia is unavailable', () => {
        // @ts-expect-error simulating an environment without matchMedia
        window.matchMedia = undefined;
        const { result } = renderHook(() => useMediaQuery('(max-width: 767px)'));
        expect(result.current).toBe(false);
    });

    it('reads the current match and reacts to changes', () => {
        const mq = stub(true);
        const { result } = renderHook(() => useMediaQuery('(max-width: 767px)'));
        expect(result.current).toBe(true);
        act(() => mq.flip(false));
        expect(result.current).toBe(false);
    });
});
