import { supabase } from './authService'; // Updated for synchronization check
import { ORDER_STATUS, ORDER_SALE_STATUSES } from '../config/constants';
import { Logger } from '../utils/logger';
import { getFriendlyError } from '../utils/errorMapper';
import { applyOrderFilters, buildCustomerSearchFilter, buildOrderSearchFilter } from './orderSearch';

interface ProcessedOrderItem {
    product_id: string;
    quantity: number;
    unit_price: number;
    total_price: number;
    notes?: string;  // Nota por línea (US-ORD-05 CA2)
    discount_type?: 'fixed' | 'percentage';
    discount_amount?: number;
}

interface CreateOrderPayload {
    tenant_id: string;
    customer_id: string;
    seller_id: string;
    subtotal: number;
    discount_type?: 'percentage' | 'fixed' | null;
    discount_amount?: number;
    total_amount: number;
    notes?: string;  // Nota del pedido (US-ORD-05 CA1)
    items: ProcessedOrderItem[];
}

export interface DraftOrderPayload {
    draftId: string | null;
    tenant_id: string;
    customer_id: string;
    seller_id: string;
    subtotal: number;
    discount_type?: 'percentage' | 'fixed' | null;
    discount_amount?: number;
    total_amount: number;
    notes?: string;  // Nota del pedido (US-ORD-05 CA1)
    items: ProcessedOrderItem[];
}

export interface OrderDTO {
    id: string;
    order_number: string;
    created_at: string;
    status: string;
    /** Origen del pedido: 'web' = tienda para clientes finales (D2). Ausente => se trata como interno. */
    origin?: 'interno' | 'web';
    /** Canal del pedido web: 'whatsapp' = "Pedir por WhatsApp" (E4.2). Ausente => 'tienda'. */
    channel?: 'tienda' | 'whatsapp' | null;
    subtotal: number;
    discount_type: 'percentage' | 'fixed' | null;
    discount_amount: number;
    total_amount: number;
    notes?: string;  // Nota del pedido (US-ORD-05 CA1)
    customer_id: string | null;
    seller_id: string | null;
    handled_by: string | null;
    /** R3a: momento de la entrega (ventana de 7 dias de Entregados). */
    delivered_at?: string | null;
    tenant_id?: string;
    customers: {
        id: string;
        business_name: string;
        contact_name?: string | null;
        phone?: string | null;
        address?: string | null;
        department?: string | null;
        municipality?: string | null;
        identification_number?: string | null;
        internal_code?: string | null;
        price_type?: string;
        /** 'whatsapp' = invitado creado por el flujo "Pedir por WhatsApp" (sin cuenta). */
        source?: 'whatsapp' | null;
        tenant_id?: string;
    } | null;
    user_profiles: { full_name: string } | null;
    creator?: { full_name: string } | null;
    dispatcher?: { full_name: string } | null;
    order_items?: OrderItemDetail[];
}

export interface OrderItemDetail {
    id: string;
    order_id: string;
    product_id: string; // Añadido para robustez
    quantity: number;
    unit_price: number;
    total_price: number;
    notes?: string;  // Nota por línea (US-ORD-05 CA2)
    discount_type?: string | null;
    discount_amount?: number | null;
    products: {
        id: string;
        name: string;
        brand: string | null;
        caliber: string | null;
        quality: string | null;
        shipment_number?: string | null;
        /** R3a: foto del producto en el panel de despacho. */
        image_url?: string | null;
    } | null;
}

/** Fila de resolve_order_for_duplicate: un item agrupado por identidad de producto. */
export interface DuplicateResolutionRow {
    product_key: string;
    name: string;
    caliber: string | null;
    quality: string | null;
    quantity: number;
    notes: string | null;
    resolved_product_id: string | null;
    current_price: number | string | null;
}

/** Filtros opcionales para la consulta de la lista de pedidos (US-HIS-01) */
export interface OrderFilters {
    status?: string;    // Valor exacto del enum: 'Draft' | 'Approved' | etc.
    dateFrom?: string;  // ISO date 'YYYY-MM-DD' — filtro gte en created_at
    dateTo?: string;    // ISO date 'YYYY-MM-DD' — filtro lte en created_at (se agrega T23:59:59)
    customerId?: string; // US-CLI-03: Filtrar pedidos de un cliente específico
    /** R2a: 'web' = origin web + channel tienda; 'whatsapp' = channel whatsapp. */
    channel?: 'web' | 'whatsapp';
    /** R2a: id de vendedor, o 'none' = sin asignar (seller_id null). */
    sellerId?: string;
    /** R3a: despachador (`handled_by`, user_profiles): id, o 'none' = sin despachador (handled_by null). */
    handledBy?: string;
    /** R2a: orden por created_at ascendente (Por aprobar = mas antiguo primero). */
    ascending?: boolean;
    /** R2a: incluye order_items + products (disponibilidad) en el select. */
    withItems?: boolean;
}

// ─────────────────────────────────────────────────────────────────
// Aprobacion de pedidos web (D2). Contrato SQL: migraciones 20261215090000 / 20261215100000.
// ─────────────────────────────────────────────────────────────────

export type WebOrderErrorKind =
    | 'forbidden' | 'invalid_status' | 'insufficient_stock'
    | 'invalid_reason' | 'not_found' | 'locked' | 'invalid_seller' | 'generic';

const WEB_ORDER_ERRORS: Record<string, { kind: WebOrderErrorKind; i18nKey: string }> = {
    '42501': { kind: 'forbidden', i18nKey: 'orders.web.errors.forbidden' },
    WA001: { kind: 'invalid_status', i18nKey: 'orders.web.errors.invalid_status' },
    WA002: { kind: 'insufficient_stock', i18nKey: 'orders.web.insufficientStock' },
    WA003: { kind: 'invalid_reason', i18nKey: 'orders.web.errors.invalid_reason' },
    WA004: { kind: 'not_found', i18nKey: 'orders.web.errors.not_found' },
    WA005: { kind: 'locked', i18nKey: 'orders.web.errors.locked' },
    WA006: { kind: 'invalid_seller', i18nKey: 'orders.web.errors.invalid_seller' },
};

/** Error tipado de la aprobacion/rechazo/listado de pedidos web: `i18nKey` es lo que se muestra. */
export class WebOrderError extends Error {
    readonly kind: WebOrderErrorKind;
    readonly i18nKey: string;
    /** Solo WA002 (stock insuficiente): detalle producto/lote/cantidades, es para personal interno. */
    readonly serverMessage?: string;

    constructor(kind: WebOrderErrorKind, i18nKey: string, serverMessage?: string) {
        super(i18nKey);
        this.name = 'WebOrderError';
        this.kind = kind;
        this.i18nKey = i18nKey;
        this.serverMessage = serverMessage;
    }
}

export const toWebOrderError = (error: { code?: string | null; message?: string | null }): WebOrderError => {
    const mapped = WEB_ORDER_ERRORS[error.code ?? ''];
    if (!mapped) return new WebOrderError('generic', 'orders.web.errors.generic');
    return new WebOrderError(
        mapped.kind,
        mapped.i18nKey,
        mapped.kind === 'insufficient_stock' ? (error.message ?? undefined) : undefined
    );
};

/** Resultado por pedido de `assign_order_seller` (R2b). `code`: WA001/WA004/... si fallo. */
export interface AssignResultItem {
    id: string;
    ok: boolean;
    code: string | null;
    orderNumber: string | null;
}

export type DispatchErrorKind = 'stale' | 'forbidden' | 'notFound' | 'invalidDispatcher' | 'invalidInput' | 'generic';

/** R3b: error tipado de las RPC de Despacho. `i18nKey` es el texto que el hook muestra en el toast. */
export class DispatchError extends Error {
    readonly kind: DispatchErrorKind;
    readonly i18nKey: string;
    constructor(kind: DispatchErrorKind, i18nKey: string, message?: string) {
        super(message ?? kind);
        this.name = 'DispatchError';
        this.kind = kind;
        this.i18nKey = i18nKey;
    }
}

/** El pedido ya cambio de estado (otro usuario lo movio): WA001 del servidor. */
export class DispatchStaleError extends DispatchError {
    constructor() {
        super('stale', 'dispatch.errors.stale', 'dispatch_stale');
        this.name = 'DispatchStaleError';
    }
}

/** Unico mapper SQLSTATE -> DispatchError de las RPC de Despacho (WA001/42501/WA004/WA006/22023). */
export const toDispatchError = (error: { code?: string | null; message?: string | null }): DispatchError => {
    switch (error.code) {
        case 'WA001': return new DispatchStaleError();
        case '42501': return new DispatchError('forbidden', 'dispatch.errors.forbidden', error.message ?? undefined);
        case 'WA004': return new DispatchError('notFound', 'dispatch.errors.notFound', error.message ?? undefined);
        case 'WA006': return new DispatchError('invalidDispatcher', 'dispatch.errors.invalidDispatcher', error.message ?? undefined);
        case '22023': return new DispatchError('invalidInput', 'dispatch.errors.assign', error.message ?? undefined);
        default: return new DispatchError('generic', 'dispatch.errors.generic', error.message ?? undefined);
    }
};

const BLANK_REASON = /^[\s\u00a0]*$/;

/** Columnas del listado y de la exportacion de pedidos (incluye `origin` y `channel` para los chips). */
export const ORDER_LIST_SELECT =
    'id, order_number, created_at, status, origin, channel, customer_id, seller_id, notes, tenant_id, ' +
    'subtotal, discount_type, discount_amount, total_amount, ' +
    'customers(id, business_name, contact_name, phone, address, department, municipality, price_type, source, tenant_id), ' +
    'creator:user_profiles!orders_seller_id_fkey(full_name)';

/** Por aprobar: agrega items con stock del producto para calcular disponibilidad (RLS aplica a los embeds). */
export const ORDER_WITH_ITEMS_SELECT =
    ORDER_LIST_SELECT +
    ', order_items(id, product_id, quantity, unit_price, total_price, products(id, name, caliber, quality, shipment_number, available_quantity, status))';

/** Perfil del cliente: listado + items minimos (nombre/calibre/calidad) para resumir lineas sin traer stock. */
export const CUSTOMER_HISTORY_SELECT =
    ORDER_LIST_SELECT + ', order_items(quantity, product_id, products(name, caliber, quality))';

/** Tamaño de pagina al leer todos los pedidos de venta de un cliente (tope de filas de PostgREST = 1000). */
const CUSTOMER_FACTS_CHUNK = 1000;

/**
 * R3a Despacho: tarjeta + panel lateral con UNA consulta (el panel no vuelve a la red al abrirse):
 * cliente con direccion/contacto, vendedor, despachador y items con producto e imagen.
 */
export const DISPATCH_SELECT =
    'id, order_number, created_at, status, origin, channel, customer_id, seller_id, handled_by, ' +
    'notes, total_amount, delivered_at, tenant_id, ' +
    'customers(id, business_name, contact_name, phone, address, department, municipality), ' +
    'creator:user_profiles!orders_seller_id_fkey(full_name), ' +
    'dispatcher:user_profiles!orders_handled_by_fkey(full_name), ' +
    'order_items(id, quantity, products(id, name, caliber, quality, shipment_number, image_url))';

/** Una consulta de columna del tablero de Despacho (las reglas las construye `buildColumnQueries`). */
export interface DispatchColumnQueryInput<C extends string = string> {
    column: C;
    filters: OrderFilters;
    orderBy: 'created_at' | 'delivered_at';
    ascending: boolean;
    /** ISO: solo Entregados sin rango de fechas (delivered_at >= since). */
    deliveredSince?: string;
    limit: number;
}

/** Resultado de una columna: las filas cargadas, el total filtrado y su error aislado (si fallo). */
export interface DispatchColumnResult {
    data: OrderDTO[];
    count: number;
    error: unknown;
}

const TAB_COUNT_STATUSES = [
    ['por-aprobar', ORDER_STATUS.PENDING],
    ['borrador', ORDER_STATUS.DRAFT],
    ['aprobado', ORDER_STATUS.APPROVED],
    ['en-preparacion', ORDER_STATUS.IN_PREPARATION],
    ['entregado', ORDER_STATUS.DELIVERED],
    ['cancelado', ORDER_STATUS.CANCELLED],
] as const;

export type OrderTabCounts = Record<(typeof TAB_COUNT_STATUSES)[number][0] | 'todos', number>;

/** Pre-consulta de clientes + filtro `.or()` de busqueda (sanitizado); `null` = sin busqueda. */
const resolveSearchFilter = async (tenantId: string, searchQuery: string, customerLimit: number): Promise<string | null> => {
    const customerFilter = buildCustomerSearchFilter(searchQuery);
    if (!customerFilter) return null;
    const { data: matchedCustomers } = await supabase
        .from('customers')
        .select('id')
        .eq('tenant_id', tenantId)
        .or(customerFilter)
        .limit(customerLimit);
    return buildOrderSearchFilter(searchQuery, (matchedCustomers ?? []).map(c => c.id));
};

/** Pedido Pending mas antiguo (para la tarjeta "Por aprobar" del Inicio). */
export interface PendingOldest {
    id: string;
    created_at: string;
    origin: string | null;
    channel: string | null;
}

export interface PendingSummary {
    count: number;
    oldest: PendingOldest | null;
}

/** Fila liviana de "Ultimos pedidos" del Inicio. */
export interface RecentOrderRow {
    id: string;
    order_number: string;
    created_at: string;
    status: string;
    total_amount: number;
    customer_name: string | null;
}

export const orderService = {
    /**
     * Conteo head-only de pedidos de un tenant (badges del menu y tabs; no trae filas).
     * Sin `status` cuenta todos (tab "Todos").
     */
    async countByStatus(tenantId: string, status?: string): Promise<number> {
        let query = supabase
            .from('orders')
            .select('id', { count: 'exact', head: true })
            .eq('tenant_id', tenantId);
        if (status) query = query.eq('status', status);

        const { count, error } = await query;
        if (error) throw error;
        return count ?? 0;
    },

    /**
     * Inicio: Pending del tenant + el mas antiguo en UNA consulta (`count:'exact'` con `limit 1`: devuelve el
     * total y la fila). RLS acota lo que ve cada rol.
     */
    async getPendingSummary(tenantId: string): Promise<PendingSummary> {
        const { data, count, error } = await supabase
            .from('orders')
            .select('id,created_at,origin,channel', { count: 'exact' })
            .eq('tenant_id', tenantId)
            .eq('status', ORDER_STATUS.PENDING)
            .order('created_at', { ascending: true })
            .limit(1);
        if (error) throw error;
        const first = (data as PendingOldest[] | null)?.[0];
        return { count: count ?? 0, oldest: first ?? null };
    },

    /** Inicio: pedidos que cuentan como venta (D2) con `created_at` dentro de [fromISO, toISO]. Head-only. */
    async countSalesOrders(tenantId: string, fromISO: string, toISO: string): Promise<number> {
        const { count, error } = await supabase
            .from('orders')
            .select('id', { count: 'exact', head: true })
            .eq('tenant_id', tenantId)
            .in('status', [...ORDER_SALE_STATUSES])
            .gte('created_at', fromISO)
            .lte('created_at', toISO);
        if (error) throw error;
        return count ?? 0;
    },

    /** Inicio: ultimos `limit` pedidos (sin Draft; incluye Cancelled), mas reciente primero. */
    async getRecentOrders(tenantId: string, limit = 5): Promise<RecentOrderRow[]> {
        const { data, error } = await supabase
            .from('orders')
            .select('id,order_number,created_at,status,total_amount,customers(business_name)')
            .eq('tenant_id', tenantId)
            .neq('status', ORDER_STATUS.DRAFT)
            .order('created_at', { ascending: false })
            .limit(limit);
        if (error) throw error;
        type Raw = Omit<RecentOrderRow, 'customer_name'> & { customers: { business_name: string } | { business_name: string }[] | null };
        return ((data ?? []) as unknown as Raw[]).map(({ customers, ...row }) => {
            const customer = Array.isArray(customers) ? customers[0] : customers;
            return { ...row, customer_name: customer?.business_name ?? null };
        });
    },

    /**
     * Perfil del cliente: (fecha, monto) de TODOS sus pedidos de venta (D2), sin tope de 1000 filas de PostgREST:
     * pagina de a `CUSTOMER_FACTS_CHUNK` con orden estable (created_at, id) hasta recibir una pagina corta.
     * El alcance lo da RLS (un vendedor `own` solo ve sus pedidos).
     */
    async getCustomerSaleFacts(customerId: string): Promise<Array<{ created_at: string; total_amount: number }>> {
        const facts: Array<{ created_at: string; total_amount: number }> = [];
        for (let from = 0; ; from += CUSTOMER_FACTS_CHUNK) {
            const { data, error } = await supabase
                .from('orders')
                .select('created_at,total_amount')
                .eq('customer_id', customerId)
                .in('status', [...ORDER_SALE_STATUSES])
                .order('created_at', { ascending: true })
                .order('id', { ascending: true })
                .range(from, from + CUSTOMER_FACTS_CHUNK - 1);
            if (error) throw error;
            const page = (data ?? []) as unknown as Array<{ created_at: string; total_amount: number | string }>;
            for (const row of page) facts.push({ created_at: row.created_at, total_amount: Number(row.total_amount) });
            if (page.length < CUSTOMER_FACTS_CHUNK) return facts;
        }
    },

    /**
     * Perfil del cliente: historial paginado SIN borradores (incluye Cancelled), mas reciente primero, con
     * `order_items` minimos para el resumen "N productos · M cajas". Mismas columnas que el listado (`OrderDTO`).
     */
    async getCustomerOrderHistory(
        tenantId: string,
        customerId: string,
        page: number = 1,
        pageSize: number = 10,
    ): Promise<{ data: OrderDTO[]; count: number }> {
        const from = (page - 1) * pageSize;
        const { data, error, count } = await supabase
            .from('orders')
            .select(CUSTOMER_HISTORY_SELECT, { count: 'exact' })
            .eq('tenant_id', tenantId)
            .eq('customer_id', customerId)
            .neq('status', ORDER_STATUS.DRAFT)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false }) // desempate estable entre paginas
            .range(from, from + pageSize - 1);
        if (error) throw error;
        return { data: (data ?? []) as unknown as OrderDTO[], count: count ?? 0 };
    },

    /** Conteos globales de los tabs de Pedidos (independientes de busqueda y filtros). */
    async countTabCounts(tenantId: string): Promise<OrderTabCounts> {
        const [perStatus, todos] = await Promise.all([
            Promise.all(TAB_COUNT_STATUSES.map(([, status]) => this.countByStatus(tenantId, status))),
            this.countByStatus(tenantId),
        ]);
        const result = { todos } as OrderTabCounts;
        TAB_COUNT_STATUSES.forEach(([tab], i) => { result[tab] = perStatus[i]; });
        return result;
    },

    async getOrderById(orderId: string): Promise<OrderDTO | null> {
        const { data, error } = await supabase
            .from('orders')
            .select(
                'id, order_number, created_at, status, origin, channel, customer_id, seller_id, handled_by, notes, tenant_id, ' +
                'subtotal, discount_type, discount_amount, total_amount, ' +
                'customers(id, business_name, contact_name, phone, address, department, municipality, identification_number, internal_code), ' +
                'creator:user_profiles!orders_seller_id_fkey(full_name), ' +
                'dispatcher:user_profiles!orders_handled_by_fkey(full_name)'
            )
            .eq('id', orderId)
            .maybeSingle();

        if (error) throw error;
        return data as unknown as OrderDTO;
    },

    async getOrders(
        tenantId: string,
        page: number = 1,
        searchQuery: string = '',
        filters?: OrderFilters,
        limit: number = 20
    ): Promise<{ data: OrderDTO[], count: number }> {
        const from = (page - 1) * limit;
        const to = from + limit - 1;

        // Revertimos a left join normal (sin !inner) para evitar problemas si un pedido no tiene cliente.
        let query = supabase
            .from('orders')
            .select(filters?.withItems ? ORDER_WITH_ITEMS_SELECT : ORDER_LIST_SELECT, { count: 'exact' })
            .eq('tenant_id', tenantId);

        const searchFilter = await resolveSearchFilter(tenantId, searchQuery, 50);
        if (searchFilter) query = query.or(searchFilter);

        // Aplicar filtros opcionales (US-HIS-01 CA2 + R2a)
        query = applyOrderFilters(query, filters);

        const { data, error, count } = await query
            .order('created_at', { ascending: filters?.ascending ?? false })
            .range(from, to);

        if (error) throw error;

        return {
            data: data as unknown as OrderDTO[],
            count: count || 0
        };
    },

    /** Obtiene TODOS los pedidos filtrados (sin paginación) para exportar a Excel */
    async getAllOrders(
        tenantId: string,
        searchQuery: string = '',
        filters?: OrderFilters
    ): Promise<OrderDTO[]> {
        let query = supabase
            .from('orders')
            .select(ORDER_LIST_SELECT)
            .eq('tenant_id', tenantId);

        const searchFilter = await resolveSearchFilter(tenantId, searchQuery, 100);
        if (searchFilter) query = query.or(searchFilter);

        query = applyOrderFilters(query, filters);

        const { data, error } = await query.order('created_at', { ascending: filters?.ascending ?? false });

        if (error) throw error;
        return (data as unknown as OrderDTO[]) || [];
    },

    /**
     * Obtiene el último pedido confirmado de un cliente (US-ORD-08)
     */
    async getLastOrderForCustomer(customerId: string): Promise<OrderDTO | null> {
        const { data, error } = await supabase
            .from('orders')
            .select(
                'id, order_number, created_at, status, customer_id, notes, ' +
                'subtotal, discount_type, discount_amount, total_amount, ' +
                'customers(id, business_name, contact_name, phone), ' +
                'creator:user_profiles!orders_seller_id_fkey(full_name), ' +
                'order_items(id)'
            )
            .eq('customer_id', customerId)
            // Ni borradores ni cancelados/rechazados: no tiene sentido "repetir" un pedido que no se concretó.
            .not('status', 'in', '("Draft","Cancelled")')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error) throw error;
        return data as unknown as OrderDTO;
    },

    /**
     * Obtiene estadísticas históricas de un cliente (US-CLI-03 CA1)
     */
    async getCustomerStats(customerId: string): Promise<{ total_orders: number; total_amount: number; avg_ticket: number }> {
        const { data, error } = await supabase
            .from('orders')
            .select('total_amount')
            .eq('customer_id', customerId)
            .not('status', 'in', '("Draft","Cancelled")');

        if (error) throw error;

        const totalOrders = data?.length || 0;
        const totalAmount = (data || []).reduce((sum, order) => sum + (order.total_amount || 0), 0);
        const avgTicket = totalOrders > 0 ? totalAmount / totalOrders : 0;

        return {
            total_orders: totalOrders,
            total_amount: totalAmount,
            avg_ticket: avgTicket
        };
    },

    async createOrder(payload: CreateOrderPayload): Promise<{ order_id: string, order_number: string }> {
        const { data, error } = await supabase.rpc('create_direct_order_atomic', {
            p_tenant_id:       payload.tenant_id,
            p_customer_id:     payload.customer_id,
            p_seller_id:       payload.seller_id,
            p_subtotal:        payload.subtotal,
            p_discount_type:   payload.discount_type ?? null,
            p_discount_amount: payload.discount_amount ?? 0,
            p_total_amount:    payload.total_amount,
            p_notes:           payload.notes ?? null,
            p_items:           payload.items,
        });

        if (error) throw error;

        const result = (data as { order_id: string; order_number: string }[])?.[0];
        if (!result) throw new Error('No se retornó ID al crear el pedido');

        return { order_id: result.order_id, order_number: result.order_number };
    },

    /**
     * Busca un Draft activo para un vendedor+cliente. Retorna el ID o null.
     * Lo usa OrderSummaryView al montar para recuperar el borrador en progreso.
     */
    async findExistingDraft(sellerId: string, customerId: string): Promise<{
        id: string;
        order_number: string;
        notes?: string | null;
        discount_type?: 'percentage' | 'fixed' | null;
        discount_amount?: number | null;
    } | null> {
        // Obtenemos el rol del usuario actual para decidir el filtro
        const { data: profile } = await supabase
            .from('user_profiles')
            .select('role')
            .eq('id', sellerId)
            .single();

        let query = supabase
            .from('orders')
            .select('id, order_number, notes, discount_type, discount_amount')
            .eq('customer_id', customerId)
            .eq('status', 'Draft');

        // Si NO es admin ni supervisor, solo puede ver sus propios borradores
        if (profile && profile.role !== 'admin' && profile.role !== 'supervisor') {
            query = query.eq('seller_id', sellerId);
        }

        const { data, error } = await query
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error || !data) return null;
        return data;
    },

    /**
     * Crea o actualiza un pedido en estado Draft.
     * SMART: si draftId es null, verifica si ya existe un borrador en DB
     * para evitar violar el índice único (seller_id, customer_id) WHERE status = 'Draft'.
     * Silent fail: retorna null en error para no interrumpir al usuario.
     */
    async upsertDraft(payload: DraftOrderPayload): Promise<string | null> {
        const DRAFT_STATUS = 'Draft';

        try {
            let orderId = payload.draftId;

            if (!orderId) {
                // Verificar si ya existe un Draft en DB antes de intentar INSERT
                const existing = await orderService.findExistingDraft(
                    payload.seller_id,
                    payload.customer_id
                );
                if (existing) {
                    orderId = existing.id; // Reutilizar el Draft existente
                }
            }

            if (!orderId) {
                // No hay Draft previo: obtener número correlativo del backend y crear cabecera
                const { data: seqData, error: seqError } = await supabase.rpc('next_order_number');
                if (seqError || !seqData) {
                    Logger.error('Error al obtener número correlativo para borrador', { action: 'upsertDraft_seq' }, seqError);
                    return null;
                }
                // next_order_number() devuelve "PED-YYYYMMDD-NNNN"; el draft usa "DRAFT-" como prefijo
                // para que el número correlativo sea el mismo al confirmar (solo cambia el prefijo)
                const orderNumber = (seqData as string).replace('PED-', 'DRAFT-');

                const { data, error } = await supabase
                    .from('orders')
                    .insert({
                        tenant_id: payload.tenant_id,
                        order_number: orderNumber,
                        customer_id: payload.customer_id,
                        seller_id: payload.seller_id,
                        status: DRAFT_STATUS,
                        origin: 'interno',  // explicito: solo la tienda (store_create_order) crea origin 'web'
                        subtotal: payload.subtotal,
                        discount_type: payload.discount_type ?? null,
                        discount_amount: payload.discount_amount ?? 0,
                        total_amount: payload.total_amount,
                        notes: payload.notes ?? null,   // US-ORD-05 — incluir desde el primer INSERT
                    })
                    .select('id')
                    .single();

                if (error || !data) return null;
                orderId = data.id;
            } else {
                // Actualizar cabecera existente
                const { error } = await supabase
                    .from('orders')
                    .update({
                        customer_id: payload.customer_id,
                        subtotal: payload.subtotal,
                        discount_type: payload.discount_type ?? null,
                        discount_amount: payload.discount_amount ?? 0,
                        total_amount: payload.total_amount,
                        notes: payload.notes ?? null,
                    })
                    .eq('id', orderId);

                if (error) {
                    Logger.error('Error al actualizar cabecera del borrador', { orderId, action: 'upsertDraft_update' }, error);
                    return null;
                }
            }

            // Reemplazar items: borrar los anteriores e insertar los nuevos
            await supabase.from('order_items').delete().eq('order_id', orderId);

            if (payload.items.length > 0) {
                const itemsToInsert = payload.items.map(item => ({
                    order_id: orderId,
                    product_id: item.product_id,
                    quantity: item.quantity,
                    unit_price: item.unit_price,
                    total_price: item.total_price,
                    notes: item.notes ?? null,
                    discount_type: item.discount_type ?? null,
                    discount_amount: item.discount_amount ?? 0,
                }));

                const { error: itemsError } = await supabase
                    .from('order_items')
                    .insert(itemsToInsert);

                if (itemsError) {
                    Logger.error('Error al insertar items en el borrador', { orderId, action: 'upsertDraft_items' }, itemsError);
                    throw itemsError;
                }
            }

            console.log('[DEBUG] upsertDraft: Success for order', orderId);
            return orderId;
        } catch (err) {
            Logger.error('Error crítico en persistencia de borrador', { action: 'upsertDraft_critical' }, err);
            throw err;
        }
    },

    /**
     * Actualiza un pedido existente (Cabecera e Ítems).
     * Útil para editar pedidos ya confirmados desde la vista de detalle.
     */
    async updateOrder(orderId: string, payload: {
        subtotal: number;
        discount_type: 'percentage' | 'fixed' | null;
        discount_amount: number;
        total_amount: number;
        notes?: string;
        items: ProcessedOrderItem[];
    }): Promise<void> {
        // 1. Actualizar cabecera
        const { error: orderError } = await supabase
            .from('orders')
            .update({
                subtotal: payload.subtotal,
                discount_type: payload.discount_type ?? null,
                discount_amount: payload.discount_amount ?? 0,
                total_amount: payload.total_amount,
                notes: payload.notes ?? null,
            })
            .eq('id', orderId);

        if (orderError) throw orderError;

        // 2. Reemplazar items
        // Gracias al trigger de DELETE, el stock se recuperará antes de borrar
        const { error: deleteError } = await supabase
            .from('order_items')
            .delete()
            .eq('order_id', orderId);

        if (deleteError) throw deleteError;

        if (payload.items.length > 0) {
            const itemsToInsert = payload.items.map(item => ({
                order_id: orderId,
                product_id: item.product_id,
                quantity: item.quantity,
                unit_price: item.unit_price,
                total_price: item.total_price,
                notes: item.notes ?? null,
                discount_type: item.discount_type ?? null,
                discount_amount: item.discount_amount ?? 0,
            }));

            const { error: itemsError } = await supabase
                .from('order_items')
                .insert(itemsToInsert);

            if (itemsError) throw itemsError;
        }
    },

    /**
     * Promueve un Draft a Confirmed vía RPC atómica.
     * El número correlativo PED-YYYYMMDD-NNNN es generado por la DB (sequence global).
     * Lanza excepciones (incluyendo errores de stock de la DB) para que la vista los capture.
     */
    async promoteDraftToConfirmed(draftId: string, payload: {
        subtotal: number;
        discount_type: 'percentage' | 'fixed' | null;
        discount_amount: number;
        total_amount: number;
        notes?: string;
        items: ProcessedOrderItem[];
    }): Promise<{ order_number: string }> {
        // El número correlativo es generado internamente por la DB (confirm_order_atomic)
        const { data: orderNumber, error: rpcError } = await supabase.rpc('confirm_order_atomic', {
            p_order_id:        draftId,
            p_subtotal:        payload.subtotal,
            p_discount_type:   payload.discount_type,
            p_discount_amount: payload.discount_amount,
            p_total_amount:    payload.total_amount,
            p_notes:           payload.notes ?? null,
            p_items:           payload.items,
        });

        if (rpcError) {
            Logger.error('Error atómico al confirmar pedido', {
                draftId,
                action: 'confirm_order_atomic'
            }, rpcError);

            const { friendlyMessage } = getFriendlyError(rpcError);
            throw new Error(friendlyMessage);
        }

        Logger.info(`Pedido confirmado exitosamente: ${orderNumber}`, { action: 'confirm_order_active', draftId });
        return { order_number: orderNumber as string };
    },

    async getOrderItems(orderId: string): Promise<OrderItemDetail[]> {
        console.log('[DEBUG] getOrderItems (via Hierarchical Fetch): Fetching for order', orderId);

        // Estrategia: Consultamos desde 'orders' para aprovechar la visibilidad garantizada del padre
        const { data, error } = await supabase
            .from('orders')
            .select(`
                order_items (
                    id,
                    order_id,
                    product_id,
                    quantity,
                    unit_price,
                    total_price,
                    notes,
                    discount_type,
                    discount_amount,
                    products (
                        id,
                        name,
                        brand,
                        caliber,
                        quality,
                        shipment_number,
                        price,
                        status
                    )
                )
            `)
            .eq('id', orderId)
            .single();

        if (error) {
            Logger.error('Error al obtener items de pedido (Jerárquico)', { orderId, action: 'getOrderItems' }, error);
            throw error;
        }

        const items = (data as any)?.order_items || [];

        // Mapeo redundante: asegurar que el product_id sea accesible si la relación falla
        const formattedData = items.map((item: any) => ({
            ...item,
            product_id: item.product_id || item.products?.id
        }));

        console.log(`[DEBUG] getOrderItems Hierarchical RESULT: Found ${formattedData.length} items`);
        return formattedData as unknown as OrderItemDetail[];
    },

    /**
     * Duplicar pedido (AOD): resuelve cada item del pedido contra el lote ACTIVO actual con stock
     * (misma identidad nombre/calibre/calidad). `resolved_product_id` NULL = no disponible.
     */
    async resolveForDuplicate(orderId: string): Promise<DuplicateResolutionRow[]> {
        const { data, error } = await supabase.rpc('resolve_order_for_duplicate', { p_order_id: orderId });
        if (error) {
            Logger.error('Error al resolver items para duplicar', { orderId, action: 'resolveForDuplicate' }, error);
            throw error;
        }
        return (data || []) as DuplicateResolutionRow[];
    },

    /**
     * DISPATCHER METHODS
     *
     * R3a: las 3 columnas del tablero en 1+3 consultas. La busqueda se resuelve UNA vez (pre-consulta de
     * clientes, sanitizada) y se reutiliza; cada columna trae filas `range(0, limit-1)` + `count` exacto del
     * MISMO filtro. Un error en una columna NO tumba a las demas (queda en su `error`).
     */
    async getDispatchColumns<C extends string>(
        tenantId: string,
        searchQuery: string,
        queries: DispatchColumnQueryInput<C>[]
    ): Promise<Record<C, DispatchColumnResult>> {
        const searchFilter = await resolveSearchFilter(tenantId, searchQuery, 50);

        const entries = await Promise.all(queries.map(async (cq): Promise<[C, DispatchColumnResult]> => {
            try {
                let query = supabase
                    .from('orders')
                    .select(DISPATCH_SELECT, { count: 'exact' })
                    .eq('tenant_id', tenantId);
                if (searchFilter) query = query.or(searchFilter);
                query = applyOrderFilters(query, cq.filters);
                if (cq.deliveredSince) query = query.gte('delivered_at', cq.deliveredSince);

                const { data, error, count } = await query
                    .order(cq.orderBy, { ascending: cq.ascending })
                    .range(0, cq.limit - 1);
                if (error) throw error;
                return [cq.column, { data: (data ?? []) as unknown as OrderDTO[], count: count ?? 0, error: null }];
            } catch (error) {
                Logger.error('Error al cargar columna de despacho', { tenantId, column: cq.column }, error);
                return [cq.column, { data: [], count: 0, error }];
            }
        }));

        return Object.fromEntries(entries) as Record<C, DispatchColumnResult>;
    },

    /** R3a: un pedido para el panel (deep link / realtime fuera de las columnas cargadas); null si no existe o no hay acceso. */
    async getDispatchOrder(orderId: string, tenantId: string): Promise<OrderDTO | null> {
        const { data, error } = await supabase
            .from('orders')
            .select(DISPATCH_SELECT)
            .eq('id', orderId)
            .eq('tenant_id', tenantId)
            // S2: Draft y Pending no pertenecen a Despacho; el deep link se trata como "no encontrado".
            .in('status', ['Approved', 'In Preparation', 'Delivered', 'Cancelled'])
            .maybeSingle();
        if (error) throw error;
        return (data as unknown as OrderDTO | null) ?? null;
    },

    /** R3b: Approved -> In Preparation en el servidor (`start_order_preparation`). WA001 -> DispatchStaleError. */
    async startPreparation(orderId: string): Promise<void> {
        const { error } = await supabase.rpc('start_order_preparation', { p_order_id: orderId });
        if (error) throw toDispatchError(error);
    },

    /** R3b: In Preparation -> Delivered en el servidor (`confirm_order_delivery`). */
    async completeDelivery(orderId: string): Promise<void> {
        const { error } = await supabase.rpc('confirm_order_delivery', { p_order_id: orderId });
        if (error) throw toDispatchError(error);
    },

    async cancelOrder(orderId: string): Promise<void> {
        const { error } = await supabase
            .from('orders')
            .update({
                status: ORDER_STATUS.CANCELLED,
            })
            .eq('id', orderId);

        if (error) throw error;
    },

    /**
     * R3b (Despacho): cancela solo desde Approved / In Preparation en el servidor (`cancel_dispatch_order`,
     * gate `despacho.delete`). Wrapper aparte para no tocar `cancelOrder` (Pedidos/Detalle).
     */
    async cancelDispatchOrder(orderId: string): Promise<void> {
        const { error } = await supabase.rpc('cancel_dispatch_order', { p_order_id: orderId });
        if (error) throw toDispatchError(error);
    },

    async deleteOrder(orderId: string): Promise<void> {
        const { error } = await supabase
            .from('orders')
            .delete()
            .eq('id', orderId);

        if (error) throw error;
    },

    /** Aprueba un pedido web Pending: valida y descuenta stock bajo lock en el servidor. */
    async approveWebOrder(orderId: string): Promise<string> {
        const { data, error } = await supabase.rpc('approve_web_order', { p_order_id: orderId });
        if (error) throw toWebOrderError(error);
        return data as string;
    },

    /** Rechaza un pedido web Pending. El motivo es obligatorio (se valida aqui y en el servidor). */
    async rejectWebOrder(orderId: string, reason: string): Promise<void> {
        if (BLANK_REASON.test(reason ?? '')) {
            throw new WebOrderError('invalid_reason', 'orders.web.errors.invalid_reason');
        }
        const { error } = await supabase.rpc('reject_web_order', { p_order_id: orderId, p_reason: reason.trim() });
        if (error) throw toWebOrderError(error);
    },

    /** R2b: asigna un vendedor a varios pedidos (1..100) en una sola llamada; resultado por pedido. */
    async assignSeller(orderIds: string[], sellerId: string): Promise<AssignResultItem[]> {
        const { data, error } = await supabase.rpc('assign_order_seller', {
            p_order_ids: orderIds,
            p_seller_id: sellerId,
        });
        if (error) throw toWebOrderError(error);
        const rows = (data ?? []) as Array<{ id: string; ok: boolean; code?: string | null; order_number?: string | null }>;
        return rows.map(r => ({ id: r.id, ok: r.ok, code: r.code ?? null, orderNumber: r.order_number ?? null }));
    },

    /** R3b: asigna (o quita con `null`) el despachador de 1..100 pedidos; resultado por pedido. */
    async assignDispatcher(orderIds: string[], dispatcherId: string | null): Promise<AssignResultItem[]> {
        const { data, error } = await supabase.rpc('assign_order_dispatcher', {
            p_order_ids: orderIds,
            p_dispatcher_id: dispatcherId,
        });
        if (error) throw toDispatchError(error);
        const rows = (data ?? []) as Array<{ id: string; ok: boolean; code?: string | null; order_number?: string | null }>;
        return rows.map(r => ({ id: r.id, ok: r.ok, code: r.code ?? null, orderNumber: r.order_number ?? null }));
    },
};
