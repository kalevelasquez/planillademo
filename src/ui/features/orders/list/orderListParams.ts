import { ORDER_STATUS } from '../../../../config/constants';

/** Tamano de pagina fijo de la lista de pedidos. */
export const ORDER_PAGE_SIZE = 25;

export type OrderTab =
    | 'por-aprobar' | 'borrador' | 'aprobado' | 'en-preparacion' | 'entregado' | 'cancelado' | 'todos';

export type OrderChannelFilter = 'todos' | 'web' | 'whatsapp';

export interface OrderListParams {
    /** `undefined` = el contenedor resuelve el tab por defecto segun permisos. */
    tab: OrderTab | undefined;
    q: string;
    canal: OrderChannelFilter;
    desde: string;
    hasta: string;
    /** '' = todos, 'none' = sin asignar, o id de vendedor. */
    vendedor: string;
    page: number;
    customerId: string;
}

export const DEFAULT_ORDER_LIST_PARAMS: OrderListParams = {
    tab: undefined, q: '', canal: 'todos', desde: '', hasta: '', vendedor: '', page: 1, customerId: '',
};

const TAB_STATUS: Record<OrderTab, string | undefined> = {
    'por-aprobar': ORDER_STATUS.PENDING,
    borrador: ORDER_STATUS.DRAFT,
    aprobado: ORDER_STATUS.APPROVED,
    'en-preparacion': ORDER_STATUS.IN_PREPARATION,
    entregado: ORDER_STATUS.DELIVERED,
    cancelado: ORDER_STATUS.CANCELLED,
    todos: undefined,
};

const TABS = Object.keys(TAB_STATUS) as OrderTab[];
const CHANNELS: OrderChannelFilter[] = ['todos', 'web', 'whatsapp'];
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Por aprobar: mas antiguo primero y con items (disponibilidad); el resto: mas reciente primero. */
export const tabToQuery = (tab: OrderTab): { status: string | undefined; ascending: boolean; withItems: boolean } => ({
    status: TAB_STATUS[tab],
    ascending: tab === 'por-aprobar',
    withItems: tab === 'por-aprobar',
});

const parsePage = (raw: string | null): number => {
    if (!raw || !/^\d+$/.test(raw)) return 1;
    const n = Number(raw);
    return n >= 1 ? n : 1;
};

export const parseOrderListParams = (sp: URLSearchParams): OrderListParams => {
    const tab = sp.get('tab') as OrderTab | null;
    const canal = sp.get('canal') as OrderChannelFilter | null;
    const desde = sp.get('desde') ?? '';
    const hasta = sp.get('hasta') ?? '';
    return {
        tab: tab && TABS.includes(tab) ? tab : undefined,
        q: sp.get('q') ?? '',
        canal: canal && CHANNELS.includes(canal) ? canal : 'todos',
        desde: ISO_DATE.test(desde) ? desde : '',
        hasta: ISO_DATE.test(hasta) ? hasta : '',
        vendedor: sp.get('vendedor') ?? '',
        page: parsePage(sp.get('page')),
        customerId: sp.get('customer_id') ?? '',
    };
};

/** Serializa omitiendo los valores por defecto (URL limpia). */
export const serializeOrderListParams = (p: OrderListParams): URLSearchParams => {
    const sp = new URLSearchParams();
    if (p.tab) sp.set('tab', p.tab);
    if (p.q) sp.set('q', p.q);
    if (p.canal !== 'todos') sp.set('canal', p.canal);
    if (p.desde) sp.set('desde', p.desde);
    if (p.hasta) sp.set('hasta', p.hasta);
    if (p.vendedor) sp.set('vendedor', p.vendedor);
    if (p.page > 1) sp.set('page', String(p.page));
    if (p.customerId) sp.set('customer_id', p.customerId);
    return sp;
};

/** "Mostrando {from}–{to} de {total}". */
export const formatRange = (page: number, size: number, total: number): { from: number; to: number; total: number } => {
    if (total <= 0) return { from: 0, to: 0, total: 0 };
    const from = (page - 1) * size + 1;
    return { from, to: Math.min(page * size, total), total };
};
