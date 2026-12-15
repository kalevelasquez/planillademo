import { useEffect, useState } from 'react';

export const HOME_POLL_MS = 60_000;

/**
 * Reloj unico del Inicio: sube `tick` cada `intervalMs` (todos los bloques refetchean con el). Pausa mientras la
 * pestana esta oculta y, al volver a verse, sube el tick de inmediato y reanuda. `setState` solo ocurre en
 * callbacks de timer/evento (nunca en el cuerpo del efecto). `updatedAt` es el instante del ultimo tick.
 */
export function useHomeClock(intervalMs: number = HOME_POLL_MS): { tick: number; updatedAt: Date } {
    const [state, setState] = useState(() => ({ tick: 0, updatedAt: new Date() }));

    useEffect(() => {
        let timer: ReturnType<typeof setInterval> | null = null;
        const bump = () => setState(s => ({ tick: s.tick + 1, updatedAt: new Date() }));
        const stop = () => {
            if (timer !== null) { clearInterval(timer); timer = null; }
        };
        const start = () => {
            if (timer === null) timer = setInterval(bump, intervalMs);
        };
        const onVisibility = () => {
            stop();
            if (document.hidden) return;
            bump();
            start();
        };

        if (!document.hidden) start();
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            stop();
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [intervalMs]);

    return state;
}
