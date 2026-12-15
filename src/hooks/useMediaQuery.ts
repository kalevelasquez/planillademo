import { useCallback, useSyncExternalStore } from 'react';

/** Suscripcion reactiva a una media query (false donde `matchMedia` no existe, p. ej. SSR / jsdom). */
export function useMediaQuery(query: string): boolean {
    const subscribe = useCallback((onChange: () => void) => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
        const mql = window.matchMedia(query);
        mql.addEventListener('change', onChange);
        return () => mql.removeEventListener('change', onChange);
    }, [query]);

    const getSnapshot = useCallback(
        () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
        [query]
    );

    return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
