import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseHomeQueryOptions {
    /** `false` => no se llama al fetcher (bloque sin permiso). */
    enabled?: boolean;
    /** Contador del reloj del Inicio: cada cambio dispara un refetch. */
    tick?: number;
}

export interface HomeQueryResult<T> {
    data: T | null;
    /** Error del ULTIMO intento; `data` conserva el valor previo (un refetch fallido no lo borra). */
    error: unknown;
    /** Solo en la primera carga: los refetch conservan `data` y no vuelven a este estado. */
    isLoading: boolean;
    /** Instante del ultimo fetch EXITOSO (null hasta el primero); un refetch fallido lo conserva. */
    updatedAt: Date | null;
    retry: () => void;
}

/**
 * Cargador generico de un bloque del Inicio. Guarda de secuencia (descarta respuestas viejas, patron de
 * `useInventorySummary`), conserva datos previos al refetchear. `fetcher` debe ser estable (useCallback):
 * cambiar su identidad (p. ej. otro periodo) dispara una nueva carga.
 */
export function useHomeQuery<T>(fetcher: () => Promise<T>, { enabled = true, tick = 0 }: UseHomeQueryOptions = {}): HomeQueryResult<T> {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<unknown>(null);
    const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
    const seqRef = useRef(0);

    // Un fetch nuevo (otro fetcher/periodo, tick o `enabled`) limpia el error AL EMPEZAR: asi la UI muestra la
    // carga en vez de un error viejo. Patron "ajustar estado durante el render" (sin setState dentro del efecto).
    const [trigger, setTrigger] = useState({ fetcher, tick, enabled });
    if (trigger.fetcher !== fetcher || trigger.tick !== tick || trigger.enabled !== enabled) {
        setTrigger({ fetcher, tick, enabled });
        setError(null);
    }

    // Pura respecto a React: el setState ocurre en los callbacks de la promesa, no en el cuerpo del efecto.
    const run = useCallback(() => {
        const seq = ++seqRef.current;
        fetcher().then(
            value => {
                if (seq !== seqRef.current) return;
                setData(value);
                setError(null);
                setUpdatedAt(new Date());
            },
            (e: unknown) => {
                if (seq !== seqRef.current) return;
                setError(e);
            },
        );
    }, [fetcher]);

    // Invalida respuestas en vuelo (cambio de tick/fetcher o desmontaje).
    const invalidate = useCallback(() => { seqRef.current++; }, []);

    useEffect(() => {
        if (!enabled) return;
        run();
        return invalidate;
    }, [enabled, tick, run, invalidate]);

    const retry = useCallback(() => {
        if (!enabled) return;
        setError(null); // feedback de carga inmediato (handler de evento, no efecto)
        run();
    }, [enabled, run]);

    return { data, error, isLoading: enabled && data === null && error === null, updatedAt, retry };
}
