import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { planillaEmpleadosService, type EmpleadoFilters, type EmpleadoResumenRow } from '../../../../services/planillaEmpleadosService';
import { anticiposService, type AnticipoActivoResumen } from '../../../../services/anticiposService';
import { buildEmpleadosResumen, type EmpleadosResumen } from './empleadosResumen';
import { resumirAnticipos, type AnticiposResumen } from './anticiposResumen';

interface Options {
    /** Nombres del catalogo de departamentos. Memoizar en el llamador: es dependencia del calculo. */
    catalogo: readonly string[];
    /** Filtro Estado vigente: solo afecta los conteos de chips, no vuelve a pedir datos. */
    estado?: EmpleadoFilters['estado'];
    /** Solo para tests; por defecto, el instante en que terminó la carga. */
    now?: Date;
}

interface Loaded {
    rows: EmpleadoResumenRow[] | null;
    anticipos: AnticipoActivoResumen[] | null;
    loadedAt: Date;
    isLoading: boolean;
}

export interface UseEmpleadosResumen {
    /** `null` mientras carga o si la lectura falló (ver `resumenError`): la UI muestra "—", nunca 0. */
    resumen: EmpleadosResumen | null;
    anticipos: AnticiposResumen | null;
    resumenError: boolean;
    anticiposError: boolean;
    isLoading: boolean;
    reload: () => Promise<void>;
}

/**
 * KPIs, conteos de chips y anticipos activos de la lista de empleados (R7a, D2/D3/D12). Dos
 * lecturas independientes: si una falla, la otra se muestra igual. Guard de secuencia (patron de
 * `useHomeQuery` de R6a): una respuesta vieja que llega tarde se descarta.
 */
export function useEmpleadosResumen({ catalogo, estado, now }: Options): UseEmpleadosResumen {
    const [loaded, setLoaded] = useState<Loaded>({ rows: null, anticipos: null, loadedAt: new Date(), isLoading: true });
    const seq = useRef(0);

    // La lectura no toca estado: el setState ocurre solo en el `.then` (callback), con el guard de secuencia.
    const load = useCallback((): Promise<void> => {
        const id = ++seq.current;
        return Promise.allSettled([
            planillaEmpleadosService.getResumenLista(),
            anticiposService.getActivosResumen(),
        ]).then(([resumenRes, anticiposRes]) => {
            if (id !== seq.current) return;
            setLoaded({
                rows: resumenRes.status === 'fulfilled' ? resumenRes.value : null,
                anticipos: anticiposRes.status === 'fulfilled' ? anticiposRes.value : null,
                loadedAt: new Date(),
                isLoading: false,
            });
        });
    }, []);

    useEffect(() => {
        void load();
        return () => { seq.current += 1; };
    }, [load]);

    const reload = useCallback(() => {
        setLoaded((prev) => ({ ...prev, isLoading: true }));
        return load();
    }, [load]);

    const resumen = useMemo(
        () => (loaded.rows ? buildEmpleadosResumen(loaded.rows, catalogo, now ?? loaded.loadedAt, estado) : null),
        [loaded.rows, loaded.loadedAt, catalogo, estado, now],
    );
    const anticipos = useMemo(() => (loaded.anticipos ? resumirAnticipos(loaded.anticipos) : null), [loaded.anticipos]);

    return {
        resumen,
        anticipos,
        resumenError: !loaded.isLoading && loaded.rows === null,
        anticiposError: !loaded.isLoading && loaded.anticipos === null,
        isLoading: loaded.isLoading,
        reload,
    };
}
