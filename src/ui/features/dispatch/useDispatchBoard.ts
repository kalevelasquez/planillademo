import { useCallback, useEffect, useRef, useState } from 'react';
import { orderService, type DispatchColumnResult } from '../../../services/orderService';
import {
    DEFAULT_DISPATCH_LIMITS, DISPATCH_PAGE_SIZE, buildColumnQueries, type DispatchLimits,
} from './dispatchColumns';
import {
    DEFAULT_DISPATCH_PARAMS, DISPATCH_COLUMNS, type DispatchColumnId, type DispatchParams,
} from './dispatchParams';

export type DispatchColumns = Record<DispatchColumnId, DispatchColumnResult>;

const EMPTY_COLUMN: DispatchColumnResult = { data: [], count: 0, error: null };
const EMPTY_COLUMNS: DispatchColumns = {
    'por-preparar': EMPTY_COLUMN, 'en-preparacion': EMPTY_COLUMN, entregados: EMPTY_COLUMN,
};
const NOT_LOADING: Record<DispatchColumnId, boolean> = {
    'por-preparar': false, 'en-preparacion': false, entregados: false,
};

interface BoardState {
    key: string;
    columns: DispatchColumns;
    fetchedAt: Date;
}

export interface UseDispatchBoardArgs {
    tenantId: string;
    params: DispatchParams;
    enabled?: boolean;
}

/**
 * Tablero de Despacho: 3 columnas, cada una con filas + total real. Una guarda de secuencia descarta
 * respuestas viejas; el estado de carga inicial se DERIVA (`state.key !== filterKey`) y los limites
 * por columna se reinician al cambiar de filtro tambien por derivacion (sin setState en efectos:
 * los setState ocurren en callbacks de promesa o de evento). Depende de primitivos, no del objeto `params`,
 * y `pedido`/`tab` no son filtros: abrir un panel o cambiar de pestana NO consulta.
 */
export function useDispatchBoard({ tenantId, params, enabled = true }: UseDispatchBoardArgs) {
    const { q, despachador, desde, hasta, orden } = params;
    const filterKey = JSON.stringify([tenantId, q, despachador, desde, hasta, orden]);

    const [state, setState] = useState<BoardState | null>(null);
    const [limitsState, setLimitsState] = useState<{ filterKey: string; limits: DispatchLimits }>({
        filterKey: '', limits: DEFAULT_DISPATCH_LIMITS,
    });
    const [loadingColumns, setLoadingColumns] = useState(NOT_LOADING);
    const seqRef = useRef(0);

    const limits = limitsState.filterKey === filterKey ? limitsState.limits : DEFAULT_DISPATCH_LIMITS;

    // Al cambiar de filtro se DESCARTAN los limites ampliados (patron "ajustar estado durante el render"):
    // sin esto, A -> B -> A reviviria {A, 20} mientras la carga inicial de A trae 10 por columna.
    if (limitsState.filterKey !== filterKey && limitsState.limits !== DEFAULT_DISPATCH_LIMITS) {
        setLimitsState({ filterKey, limits: DEFAULT_DISPATCH_LIMITS });
    }

    /** Consulta las columnas pedidas; un fallo inesperado se aisla en cada columna (no rechaza). */
    const fetchColumns = useCallback(async (
        ids: readonly DispatchColumnId[],
        lim: DispatchLimits
    ): Promise<Partial<DispatchColumns>> => {
        const queries = buildColumnQueries(
            { ...DEFAULT_DISPATCH_PARAMS, q, despachador, desde, hasta, orden }, lim, new Date()
        ).filter(c => ids.includes(c.column));
        try {
            return await orderService.getDispatchColumns(tenantId, q, queries);
        } catch (error) {
            return Object.fromEntries(ids.map(id => [id, { data: [], count: 0, error }]));
        }
    }, [tenantId, q, despachador, desde, hasta, orden]);

    useEffect(() => {
        if (!enabled || !tenantId) return;
        const seq = ++seqRef.current;
        void fetchColumns(DISPATCH_COLUMNS, DEFAULT_DISPATCH_LIMITS).then(columns => {
            if (seq === seqRef.current) setState({ key: filterKey, columns: { ...EMPTY_COLUMNS, ...columns }, fetchedAt: new Date() });
        });
    }, [enabled, tenantId, filterKey, fetchColumns]);

    /** Mezcla el resultado parcial de UNA columna sin tocar las demas. */
    const mergeColumn = useCallback((column: DispatchColumnId, result: Partial<DispatchColumns>) => {
        const next = result[column];
        if (!next) return;
        setState(prev => (prev && prev.key === filterKey ? { ...prev, columns: { ...prev.columns, [column]: next } } : prev));
    }, [filterKey]);

    const refetchColumn = useCallback(async (column: DispatchColumnId, lim: DispatchLimits) => {
        const seq = seqRef.current;
        setLoadingColumns(prev => ({ ...prev, [column]: true }));
        const result = await fetchColumns([column], lim);
        if (seq === seqRef.current) mergeColumn(column, result);
        setLoadingColumns(prev => ({ ...prev, [column]: false }));
    }, [fetchColumns, mergeColumn]);

    /** "+N mas": solo esa columna, siguiente pagina (+10). */
    const loadMore = useCallback((column: DispatchColumnId) => {
        const next = { ...limits, [column]: limits[column] + DISPATCH_PAGE_SIZE };
        setLimitsState({ filterKey, limits: next });
        void refetchColumn(column, next);
    }, [limits, filterKey, refetchColumn]);

    /** Reintenta solo esa columna con su limite actual. */
    const retry = useCallback((column: DispatchColumnId) => refetchColumn(column, limits), [limits, refetchColumn]);

    /** Refresca las 3 columnas con los limites actuales (range 0..limit-1): conserva lo ya cargado. */
    const refetch = useCallback(async () => {
        if (!enabled || !tenantId) return;
        const seq = ++seqRef.current;
        const columns = await fetchColumns(DISPATCH_COLUMNS, limits);
        if (seq === seqRef.current) setState({ key: filterKey, columns: { ...EMPTY_COLUMNS, ...columns }, fetchedAt: new Date() });
    }, [enabled, tenantId, fetchColumns, limits, filterKey]);

    const current = state && state.key === filterKey ? state : null;
    return {
        columns: current?.columns ?? EMPTY_COLUMNS,
        isLoading: enabled && !!tenantId && current === null,
        loadingColumns,
        limits,
        fetchedAt: current?.fetchedAt ?? null,
        loadMore,
        retry,
        refetch,
    };
}
