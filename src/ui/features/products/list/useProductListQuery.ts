import { useCallback, useEffect, useRef, useState } from 'react';
import { productService, INITIAL_FILTERS, type Product, type GetProductsOptions } from '../../../../services/productService';
import { PRODUCT_CAT_DADOS_DE_BAJA, PRODUCT_PAGE_SIZE, type ProductListParams } from './productListParams';

interface QueryResult {
    key: string;
    data: Product[];
    count: number;
    error: unknown;
}

export interface UseProductListQueryArgs {
    tenantId: string;
    params: ProductListParams;
    enabled?: boolean;
}

/** Alcance de la lista (igual que antes de R4a): lotes en vigor + dados de baja, recortados por ultima importacion. */
const LIST_STATUSES = ['active', 'incomplete', 'unavailable'];

/** `cat` -> options: '' = Todos, 'baja' = chip "Dados de baja" (status unavailable, sin recorte historico), resto = category_id. */
export const buildProductListOptions = (p: Pick<ProductListParams, 'cat' | 'orden'>): GetProductsOptions => ({
    sort: p.orden,
    searchSku: true,
    categoryId: p.cat && p.cat !== PRODUCT_CAT_DADOS_DE_BAJA ? p.cat : undefined,
    status: p.cat === PRODUCT_CAT_DADOS_DE_BAJA ? 'unavailable' : undefined,
});

/**
 * Lista paginada de lotes para los params actuales. Guarda de secuencia + resultado con llave: el estado de
 * carga se deriva (resultado.key !== queryKey), sin setState sincrono en efectos. `patchRow(s)` edita el
 * resultado actual sin volver a pedirlo (la fila no salta al cambiar stock/estado bajo `menos-stock`).
 */
export function useProductListQuery({ tenantId, params, enabled = true }: UseProductListQueryArgs) {
    const [result, setResult] = useState<QueryResult | null>(null);
    const seqRef = useRef(0);

    // Primitivos (no el objeto `params`): identidad estable aunque el llamador cree uno nuevo por render.
    const { page, q, cat, orden } = params;
    const queryKey = JSON.stringify([tenantId, page, q, cat, orden]);

    const fetchResult = useCallback(async (): Promise<QueryResult> => {
        try {
            const { data, count } = await productService.getProducts(
                page, q, PRODUCT_PAGE_SIZE, LIST_STATUSES, INITIAL_FILTERS, true,
                buildProductListOptions({ cat, orden }),
            );
            return { key: queryKey, data, count, error: null };
        } catch (error) {
            return { key: queryKey, data: [], count: 0, error };
        }
    }, [page, q, cat, orden, queryKey]);

    useEffect(() => {
        if (!enabled || !tenantId) return;
        const seq = ++seqRef.current;
        void fetchResult().then(next => {
            if (seq === seqRef.current) setResult(next);
        });
    }, [enabled, tenantId, fetchResult]);

    const refetch = useCallback(async () => {
        if (!enabled || !tenantId) return;
        const seq = ++seqRef.current;
        const next = await fetchResult();
        if (seq === seqRef.current) setResult(next);
    }, [enabled, tenantId, fetchResult]);

    const patchRows = useCallback((mapper: (rows: Product[]) => Product[]) => {
        setResult(prev => (prev && prev.key === queryKey ? { ...prev, data: mapper(prev.data) } : prev));
    }, [queryKey]);

    const patchRow = useCallback((id: string, patch: Partial<Product>) => {
        patchRows(rows => rows.map(r => (r.id === id ? { ...r, ...patch } : r)));
    }, [patchRows]);

    const current = result && result.key === queryKey ? result : null;
    return {
        data: current?.data ?? [],
        count: current?.count ?? 0,
        error: current?.error ?? null,
        isLoading: enabled && !!tenantId && current === null,
        queryKey,
        refetch,
        patchRow,
        patchRows,
    };
}
