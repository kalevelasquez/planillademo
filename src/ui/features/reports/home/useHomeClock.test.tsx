import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useHomeClock } from './useHomeClock';

let hidden = false;
const setHidden = (v: boolean) => {
    hidden = v;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
};

beforeEach(() => {
    hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T15:00:00Z'));
});
afterEach(() => { vi.useRealTimers(); });

describe('useHomeClock', () => {
    it('arranca en tick 0 con updatedAt = ahora', () => {
        const { result } = renderHook(() => useHomeClock());
        expect(result.current.tick).toBe(0);
        expect(result.current.updatedAt.toISOString()).toBe('2026-12-14T15:00:00.000Z');
    });

    it('cada 60 s sube el tick y actualiza updatedAt', () => {
        const { result } = renderHook(() => useHomeClock());
        act(() => { vi.advanceTimersByTime(59_999); });
        expect(result.current.tick).toBe(0);
        act(() => { vi.advanceTimersByTime(1); });
        expect(result.current.tick).toBe(1);
        expect(result.current.updatedAt.toISOString()).toBe('2026-12-14T15:01:00.000Z');
        act(() => { vi.advanceTimersByTime(60_000); });
        expect(result.current.tick).toBe(2);
    });

    it('usa un unico intervalo', () => {
        const spy = vi.spyOn(globalThis, 'setInterval');
        const { rerender } = renderHook(() => useHomeClock());
        rerender();
        expect(spy).toHaveBeenCalledTimes(1);
        spy.mockRestore();
    });

    it('no avanza mientras la pestana esta oculta (120 s)', () => {
        const { result } = renderHook(() => useHomeClock());
        setHidden(true);
        act(() => { vi.advanceTimersByTime(120_000); });
        expect(result.current.tick).toBe(0);
    });

    it('arrancar oculta no programa intervalo', () => {
        hidden = true;
        const { result } = renderHook(() => useHomeClock());
        act(() => { vi.advanceTimersByTime(180_000); });
        expect(result.current.tick).toBe(0);
    });

    it('al volver visible sube el tick de inmediato, refresca updatedAt y reanuda el intervalo', () => {
        const { result } = renderHook(() => useHomeClock());
        setHidden(true);
        act(() => { vi.advanceTimersByTime(120_000); });
        setHidden(false);
        expect(result.current.tick).toBe(1);
        expect(result.current.updatedAt.toISOString()).toBe('2026-12-14T15:02:00.000Z');
        act(() => { vi.advanceTimersByTime(60_000); });
        expect(result.current.tick).toBe(2);
    });

    it('visibilitychange con la pestana visible no duplica el intervalo', () => {
        const { result } = renderHook(() => useHomeClock());
        setHidden(false);
        setHidden(false);
        expect(result.current.tick).toBe(2);
        act(() => { vi.advanceTimersByTime(60_000); });
        expect(result.current.tick).toBe(3);
    });

    it('al desmontar limpia intervalo y listener', () => {
        const remove = vi.spyOn(document, 'removeEventListener');
        const { result, unmount } = renderHook(() => useHomeClock());
        unmount();
        expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
        const before = result.current.tick;
        act(() => { vi.advanceTimersByTime(120_000); });
        expect(vi.getTimerCount()).toBe(0);
        expect(result.current.tick).toBe(before);
        remove.mockRestore();
    });
});
