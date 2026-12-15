/**
 * Estado de la lista de Productos (/inventario) en la URL (R4a). Mismo patron que `dispatchParams` /
 * `orderListParams`: parse tolerante (valor invalido -> default) y serialize que omite defaults.
 */
import type { ProductSort } from '../../../../services/productService';

export type ProductTab = 'inventario' | 'cuarentena' | 'importaciones';
/** Tab que entiende `useQuarantine` (nombres historicos). */
export type LegacyProductTab = 'active' | 'quarantine' | 'history';

export interface ProductListParams {
    tab: ProductTab;
    /** `category_id`, `PRODUCT_CAT_DADOS_DE_BAJA` o '' (= Todos). */
    cat: string;
    q: string;
    orden: ProductSort;
    page: number;
}

export const PRODUCT_PAGE_SIZE = 25;

/** Valor de `cat` del chip "Dados de baja" (lista TODOS los lotes `unavailable`). No es un category_id. */
export const PRODUCT_CAT_DADOS_DE_BAJA = 'baja';

export const PRODUCT_TABS: readonly ProductTab[] = ['inventario', 'cuarentena', 'importaciones'];
export const PRODUCT_SORTS: readonly ProductSort[] = ['menos-stock', 'mas-dias', 'reciente'];

export const DEFAULT_PRODUCT_LIST_PARAMS: ProductListParams = {
    tab: 'inventario', cat: '', q: '', orden: 'menos-stock', page: 1,
};

const pick = <T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.includes(raw as T) ? (raw as T) : fallback;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `cat` valido por forma: '' (Todos), el sentinel `baja` o un uuid. Nunca llega a `.eq('category_id')` otra cosa. */
const parseCat = (raw: string | null): string =>
    raw === PRODUCT_CAT_DADOS_DE_BAJA || (raw !== null && UUID_SHAPE.test(raw)) ? raw : '';

const parsePage = (raw: string | null): number => {
    if (!raw || !/^\d+$/.test(raw)) return 1;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n >= 1 ? n : 1;
};

export const parseProductListParams = (sp: URLSearchParams): ProductListParams => ({
    tab: pick(sp.get('tab'), PRODUCT_TABS, DEFAULT_PRODUCT_LIST_PARAMS.tab),
    cat: parseCat(sp.get('cat')),
    q: sp.get('q') ?? '',
    orden: pick(sp.get('orden'), PRODUCT_SORTS, DEFAULT_PRODUCT_LIST_PARAMS.orden),
    page: parsePage(sp.get('page')),
});

/** Serializa omitiendo los valores por defecto (URL limpia). */
export const serializeProductListParams = (p: ProductListParams): URLSearchParams => {
    const sp = new URLSearchParams();
    if (p.tab !== DEFAULT_PRODUCT_LIST_PARAMS.tab) sp.set('tab', p.tab);
    if (p.cat) sp.set('cat', p.cat);
    if (p.q) sp.set('q', p.q);
    if (p.orden !== DEFAULT_PRODUCT_LIST_PARAMS.orden) sp.set('orden', p.orden);
    if (p.page > 1) sp.set('page', String(p.page));
    return sp;
};

export const toLegacyTab = (tab: ProductTab): LegacyProductTab =>
    tab === 'cuarentena' ? 'quarantine' : tab === 'importaciones' ? 'history' : 'active';
