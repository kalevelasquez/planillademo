/**
 * supabase/functions/_shared/whatsappOrderApi.ts
 * Cliente tipado de los RPC del bot de pedidos (2b, design "SQL Interfaces"): solo service_role.
 * Mapea filas SQL -> ProductOption/CartItem y SQLSTATE -> OrderApiError tipado. Nunca propaga el mensaje
 * crudo del error (podria traer datos del payload): solo el sqlstate.
 */
import type { BotContext, CartItem, PlaceOrderResult, ProductOption } from './whatsappOrderFlow.ts';
import { normalizeSaleUnit } from './whatsappUnits.ts';

export interface OrderApiDeps {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string; details?: string; hint?: string } | null }>;
}

export type OrderApiErrorCode = 'SW001' | 'SG002' | 'SG003' | 'SG004' | 'SG005' | 'SW008' | 'other';

export class OrderApiError extends Error {
    readonly code: OrderApiErrorCode;
    readonly sqlstate: string | null;
    readonly itemName?: string;
    constructor(code: OrderApiErrorCode, sqlstate: string | null, itemName?: string) {
        super(`whatsapp order api failed (${sqlstate ?? 'unknown'})`);
        this.name = 'OrderApiError';
        this.code = code;
        this.sqlstate = sqlstate;
        this.itemName = itemName;
    }
}

const TYPED = new Set(['SW001', 'SG002', 'SG003', 'SG004', 'SG005', 'SW008']);
const SEARCH_LIMIT = 5;
const ALT_LIMIT = 4;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number => {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : 0;
};

function mapOption(raw: unknown): ProductOption | null {
    if (!isRecord(raw) || typeof raw.product_key !== 'string' || typeof raw.name !== 'string') return null;
    return {
        product_key: raw.product_key,
        name: raw.name,
        caliber: str(raw.caliber),
        quality: str(raw.quality),
        sale_unit: normalizeSaleUnit(str(raw.sale_unit)),
        price: num(raw.price),
        available: Math.floor(num(raw.available)),
    };
}

function mapOptions(data: unknown): ProductOption[] {
    if (!Array.isArray(data)) return [];
    return data.map(mapOption).filter((o): o is ProductOption => o !== null);
}

export interface PlaceOrderArgs {
    tenantId: string;
    conversationId: string;
    flowId: string;
    items: CartItem[];
    name: string;
    address: string;
}

export function createOrderApi(deps: OrderApiDeps) {
    async function call(fn: string, args: Record<string, unknown>, items?: CartItem[]): Promise<unknown> {
        const { data, error } = await deps.rpc(fn, args);
        if (error) {
            const state = error.code ?? null;
            if (state && TYPED.has(state)) {
                let itemName: string | undefined;
                if (state === 'SW001' && items) {
                    const blob = `${error.message ?? ''} ${error.details ?? ''} ${error.hint ?? ''}`;
                    itemName = items.find((i) => blob.includes(i.product_key))?.name;
                }
                throw new OrderApiError(state as OrderApiErrorCode, state, itemName);
            }
            throw new OrderApiError('other', state);
        }
        return data;
    }

    return {
        async searchProducts(tenantId: string, query: string): Promise<ProductOption[]> {
            return mapOptions(await call('whatsapp_bot_search_products', { p_tenant_id: tenantId, p_query: query, p_limit: SEARCH_LIMIT }));
        },
        async alternatives(tenantId: string, productKey: string): Promise<ProductOption[]> {
            return mapOptions(await call('whatsapp_bot_alternatives', { p_tenant_id: tenantId, p_product_key: productKey, p_limit: ALT_LIMIT }));
        },
        async placeOrder(a: PlaceOrderArgs): Promise<PlaceOrderResult> {
            const data = await call('whatsapp_bot_place_order', {
                p_tenant_id: a.tenantId,
                p_conversation_id: a.conversationId,
                p_flow_id: a.flowId,
                p_items: a.items.map((i) => ({ product_key: i.product_key, quantity: i.quantity })),
                p_name: a.name,
                p_delivery_address: a.address,
            }, a.items);
            if (!isRecord(data) || (data.result !== 'created' && data.result !== 'existing') || typeof data.order_id !== 'string') {
                throw new OrderApiError('other', null);
            }
            return {
                result: data.result,
                order_id: data.order_id,
                order_number: String(data.order_number ?? ''),
                total: num(data.total),
                customer_id: String(data.customer_id ?? ''),
            };
        },
        async findStoreOrder(tenantId: string, conversationId: string, orderNumber: string): Promise<{ found: boolean; orderNumber?: string }> {
            const data = await call('whatsapp_bot_find_store_order', {
                p_tenant_id: tenantId, p_conversation_id: conversationId, p_order_number: orderNumber,
            });
            if (isRecord(data) && data.found === true) return { found: true, orderNumber: String(data.order_number ?? orderNumber) };
            return { found: false };
        },
        async getContext(tenantId: string, conversationId: string): Promise<BotContext> {
            const data = await call('whatsapp_bot_context', { p_tenant_id: tenantId, p_conversation_id: conversationId });
            const d = isRecord(data) ? data : {};
            const c = isRecord(d.customer) ? d.customer : null;
            return {
                customer: c && typeof c.id === 'string'
                    ? { id: c.id, name: str(c.name) ?? '', address: str(c.address), status: str(c.status) ?? 'activo' }
                    : null,
                wa_id: str(d.wa_id),
                utility: str(d.utility),
                marketing: str(d.marketing),
                ...(d.ambiguous === true ? { ambiguous: true } : {}),
            };
        },
        /** Acepta `{flow, bot_rev}` o el mismo objeto anidado en `state`. */
        async getState(conversationId: string): Promise<{ flow: unknown; rev: number }> {
            const data = await call('whatsapp_bot_get_state', { p_conversation_id: conversationId });
            const root = isRecord(data) ? data : {};
            const d = isRecord(root.state) ? root.state : root;
            return { flow: d.flow ?? null, rev: Math.floor(num(d.bot_rev)) };
        },
        async saveFlow(conversationId: string, expectedRev: number, flow: unknown): Promise<boolean> {
            const data = await call('whatsapp_bot_save_flow', { p_conversation_id: conversationId, p_expected_rev: expectedRev, p_flow: flow });
            return data === true;
        },
    };
}

export type OrderApi = ReturnType<typeof createOrderApi>;
