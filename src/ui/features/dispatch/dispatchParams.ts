/**
 * Estado del tablero de Despacho en la URL (R3a). Mismo patron que `orderListParams` (R2a):
 * parse tolerante (valores invalidos -> default) y serialize que omite defaults.
 */

export type DispatchColumnId = 'por-preparar' | 'en-preparacion' | 'entregados';

/** `antiguos` = created_at ASC (default, el mas viejo primero); `recientes` = DESC. */
export type DispatchOrden = 'antiguos' | 'recientes';

export interface DispatchParams {
    q: string;
    /** '' = todos, 'none' = sin despachador, o id de usuario. */
    despachador: string;
    desde: string;
    hasta: string;
    orden: DispatchOrden;
    /** Id del pedido abierto en el panel lateral ('' = cerrado). */
    pedido: string;
    /** Columna visible en mobile. */
    tab: DispatchColumnId;
}

export const DISPATCH_COLUMNS: readonly DispatchColumnId[] = ['por-preparar', 'en-preparacion', 'entregados'];

export const DEFAULT_DISPATCH_PARAMS: DispatchParams = {
    q: '', despachador: '', desde: '', hasta: '', orden: 'antiguos', pedido: '', tab: 'por-preparar',
};

const ORDENES: readonly DispatchOrden[] = ['antiguos', 'recientes'];
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const pick = <T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.includes(raw as T) ? (raw as T) : fallback;

const isoDateOrEmpty = (raw: string | null): string => (raw && ISO_DATE.test(raw) ? raw : '');

export const parseDispatchParams = (sp: URLSearchParams): DispatchParams => {
    const desde = isoDateOrEmpty(sp.get('desde'));
    const hasta = isoDateOrEmpty(sp.get('hasta'));
    // Rango invertido en la URL (S4): se intercambian en vez de devolver un rango vacio.
    const reversed = desde !== '' && hasta !== '' && desde > hasta;
    return {
        q: sp.get('q') ?? '',
        despachador: sp.get('despachador') ?? '',
        desde: reversed ? hasta : desde,
        hasta: reversed ? desde : hasta,
        orden: pick(sp.get('orden'), ORDENES, DEFAULT_DISPATCH_PARAMS.orden),
        pedido: sp.get('pedido') ?? '',
        tab: pick(sp.get('tab'), DISPATCH_COLUMNS, DEFAULT_DISPATCH_PARAMS.tab),
    };
};

/** Serializa omitiendo los valores por defecto (URL limpia). */
export const serializeDispatchParams = (p: DispatchParams): URLSearchParams => {
    const sp = new URLSearchParams();
    if (p.q) sp.set('q', p.q);
    if (p.despachador) sp.set('despachador', p.despachador);
    if (p.desde) sp.set('desde', p.desde);
    if (p.hasta) sp.set('hasta', p.hasta);
    if (p.orden !== DEFAULT_DISPATCH_PARAMS.orden) sp.set('orden', p.orden);
    if (p.pedido) sp.set('pedido', p.pedido);
    if (p.tab !== DEFAULT_DISPATCH_PARAMS.tab) sp.set('tab', p.tab);
    return sp;
};
