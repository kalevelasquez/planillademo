import { useCallback, useEffect, useRef, useState } from 'react';
import { productService, type ProductCategory } from '../../../../services/productService';
import { computeInventorySummary, type InventorySummary } from './inventorySummary';

interface Loaded extends InventorySummary {
    categories: ProductCategory[];
}

const EMPTY: Loaded = {
    kpis: { stockTotal: 0, lotCount: 0, value: 0, lowStock: 0, aged: 0 },
    countsByCategory: {},
    maxStock: 0,
    categories: [],
};

export interface UseInventorySummaryArgs {
    tenantId: string;
    enabled?: boolean;
}

/**
 * Resumen GLOBAL del inventario (KPIs, conteos por categoria, maximo de stock para la barra): independiente
 * de pagina, busqueda, chip y orden. Una guarda de secuencia descarta respuestas viejas; `refetch` conserva
 * los valores previos mientras carga (sin parpadeo a cero). `today` se toma al calcular, no en render.
 */
export function useInventorySummary({ tenantId, enabled = true }: UseInventorySummaryArgs) {
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    const [error, setError] = useState<unknown>(null);
    const seqRef = useRef(0);

    // Pura (sin setState): el setState ocurre en el callback de la promesa, no en el cuerpo del efecto.
    const fetchSummary = useCallback(async (): Promise<{ ok: true; value: Loaded } | { ok: false; error: unknown }> => {
        try {
            const [rows, categories] = await Promise.all([productService.getInventorySummary(), productService.getCategories()]);
            return { ok: true, value: { ...computeInventorySummary(rows, new Date()), categories } };
        } catch (e) {
            return { ok: false, error: e };
        }
    }, []);

    const apply = useCallback((seq: number, res: Awaited<ReturnType<typeof fetchSummary>>) => {
        if (seq !== seqRef.current) return;
        if (res.ok) { setLoaded(res.value); setError(null); } else { setError(res.error); }
    }, []);

    useEffect(() => {
        if (!enabled || !tenantId) return;
        const seq = ++seqRef.current;
        void fetchSummary().then(res => apply(seq, res));
    }, [enabled, tenantId, fetchSummary, apply]);

    const refetch = useCallback(async () => {
        if (!enabled || !tenantId) return;
        const seq = ++seqRef.current;
        apply(seq, await fetchSummary());
    }, [enabled, tenantId, fetchSummary, apply]);

    const data = loaded ?? EMPTY;
    return {
        kpis: data.kpis,
        countsByCategory: data.countsByCategory,
        maxStock: data.maxStock,
        categories: data.categories,
        error,
        isLoading: enabled && !!tenantId && loaded === null && error === null,
        refetch,
    };
}
