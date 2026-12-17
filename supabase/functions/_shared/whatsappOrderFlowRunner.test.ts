import { describe, expect, it, vi } from 'vitest';
import type { LogEntry } from './guestOrder.ts';
import type { BotContext, CartItem, FlowState, ProductOption } from './whatsappOrderFlow.ts';
import { runFlow, type FlowCache, type FlowRow } from './whatsappOrderFlowRunner.ts';

const TENANT = 't1';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const FID = '22222222-2222-4222-8222-222222222222';
type Err = { code?: string; message?: string } | null;
type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: Err }>;

const row = (over: Partial<FlowRow> = {}): FlowRow => ({
    wamid: 'wamid.A1', wa_id: '50370000000', user_id: null, body: 'hola', conversation_id: 'conv-1', customer_id: null,
    conversation_state: {}, ...over,
});

const ctxE1: BotContext = { customer: null, wa_id: '50370000000', utility: null, marketing: null };
const opt = (n: number): ProductOption => ({
    product_key: `k${n}`, name: `Aguacate ${n}`, caliber: null, quality: null, sale_unit: 'caja', price: 10, available: 9,
});
const item: CartItem = { product_key: 'k1', name: 'Aguacate 1', caliber: null, quality: null, sale_unit: 'caja', price: 10, quantity: 2 };
const flow = (over: Partial<FlowState> = {}): FlowState => ({
    v: 1, fid: FID, step: 'search', updated_at: NOW.toISOString(), known: false, items: [], askUtility: true, askMarketing: true, retries: 0, ...over,
});

interface Harness {
    rpc: ReturnType<typeof vi.fn>;
    logs: LogEntry[];
    order: string[];
    calls: (fn: string) => Record<string, unknown>[];
    cache: FlowCache;
    deps: { rpc: Rpc; now: () => Date; log: (e: LogEntry) => void; newId: () => string };
}

function harness(over: Record<string, (args: Record<string, unknown>) => { data: unknown; error: Err }> = {}): Harness {
    const logs: LogEntry[] = [];
    const order: string[] = [];
    const defaults: Record<string, (a: Record<string, unknown>) => { data: unknown; error: Err }> = {
        whatsapp_bot_context: () => ({ data: ctxE1, error: null }),
        whatsapp_bot_save_flow: () => ({ data: true, error: null }),
        whatsapp_bot_get_state: () => ({ data: { flow: null, bot_rev: 0 }, error: null }),
        whatsapp_bot_search_products: () => ({ data: [opt(1), opt(2)], error: null }),
        whatsapp_bot_alternatives: () => ({ data: [], error: null }),
        whatsapp_bot_place_order: () => ({ data: { result: 'created', order_id: 'o1', order_number: 77, total: 20, customer_id: 'c9' }, error: null }),
        whatsapp_bot_find_store_order: () => ({ data: { found: false }, error: null }),
        whatsapp_record_consent: () => ({ data: true, error: null }),
        whatsapp_enqueue_outbound: () => ({ data: { enqueued: true, id: 'o', reason: null }, error: null }),
    };
    const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
        order.push(fn);
        const h = over[fn] ?? defaults[fn];
        if (!h) return { data: null, error: { code: 'XX000' } };
        return h(args);
    });
    const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1] as Record<string, unknown>);
    return { rpc, logs, order, calls, cache: new Map(), deps: { rpc: rpc as unknown as Rpc, now: () => NOW, log: (e) => logs.push(e), newId: () => FID } };
}
const run = (h: Harness, r: FlowRow) => runFlow(h.deps, TENANT, r, h.cache);
const bodies = (h: Harness) => h.calls('whatsapp_enqueue_outbound').map((a) => (a.p_payload as { body: string }).body);

describe('runner - ejecucion de efectos', () => {
    it('flujo nuevo: context -> CAS save (rev 0) -> encola saludo; orden D3: efectos, save, enqueue', async () => {
        const h = harness();
        const n = await run(h, row());
        expect(n).toBe(1);
        expect(h.order).toEqual(['whatsapp_bot_context', 'whatsapp_bot_save_flow', 'whatsapp_enqueue_outbound']);
        const save = h.calls('whatsapp_bot_save_flow')[0];
        expect(save).toMatchObject({ p_conversation_id: 'conv-1', p_expected_rev: 0 });
        expect((save.p_flow as FlowState).step).toBe('search');
        expect((save.p_flow as FlowState).boot).toBeUndefined();
        expect(h.calls('whatsapp_enqueue_outbound')[0]).toMatchObject({
            p_tenant_id: TENANT, p_event_type: 'bot_reply', p_dedupe_key: 'bot_reply:wamid.a1:0', p_to_wa_id: '50370000000', p_kind: 'text', p_category: 'service',
        });
        expect(bodies(h)[0]).toMatch(/producto/i);
    });

    it('search: busca, muestra opciones y guarda el flujo en pick', async () => {
        const h = harness();
        await run(h, row({ body: 'aguacate', conversation_state: { flow: flow(), bot_rev: 3 } }));
        expect(h.calls('whatsapp_bot_search_products')).toEqual([{ p_tenant_id: TENANT, p_query: 'aguacate', p_limit: 5 }]);
        expect((h.calls('whatsapp_bot_save_flow')[0].p_flow as FlowState).step).toBe('pick');
        expect(h.calls('whatsapp_bot_save_flow')[0].p_expected_rev).toBe(3);
        expect(bodies(h)[0]).toContain('1. Aguacate 1');
    });

    it('stock corto: efecto alternatives (ciclo adicional)', async () => {
        const h = harness();
        const s = flow({ step: 'qty', selected: { ...opt(1), available: 3 } });
        await run(h, row({ body: '5', conversation_state: { flow: s, bot_rev: 1 } }));
        expect(h.calls('whatsapp_bot_alternatives')).toEqual([{ p_tenant_id: TENANT, p_product_key: 'k1', p_limit: 4 }]);
        expect(bodies(h)[0]).toMatch(/Solo hay 3 cajas/);
    });

    it('CONFIRMAR final: place_order con fid y datos, responde numero y pregunta (a); guarda ask_updates', async () => {
        const h = harness();
        const s = flow({ step: 'final', items: [item], name: 'Juan Pérez', address: 'Col. Escalón 1' });
        await run(h, row({ wamid: 'wamid.C1', body: 'CONFIRMAR', conversation_state: { flow: s, bot_rev: 5 } }));
        expect(h.calls('whatsapp_bot_place_order')).toEqual([{
            p_tenant_id: TENANT, p_conversation_id: 'conv-1', p_flow_id: FID,
            p_items: [{ product_key: 'k1', quantity: 2 }], p_name: 'Juan Pérez', p_delivery_address: 'Col. Escalón 1',
        }]);
        expect(bodies(h)[0]).toContain('N.º 77');
        expect(bodies(h)).toHaveLength(2);
        expect((h.calls('whatsapp_bot_save_flow')[0].p_flow as FlowState).step).toBe('ask_updates');
        // orden D3: place_order antes de save, save antes de enqueue
        expect(h.order.indexOf('whatsapp_bot_place_order')).toBeLessThan(h.order.indexOf('whatsapp_bot_save_flow'));
        expect(h.order.indexOf('whatsapp_bot_save_flow')).toBeLessThan(h.order.indexOf('whatsapp_enqueue_outbound'));
        expect(h.calls('whatsapp_enqueue_outbound')[0]).toMatchObject({ p_customer_id: 'c9' });
    });

    it('CONFIRMAR repetido (mismo fid -> existing): mismo mensaje, un solo pedido (el RPC es idempotente)', async () => {
        const created = harness();
        const existing = harness({ whatsapp_bot_place_order: () => ({ data: { result: 'existing', order_id: 'o1', order_number: 77, total: 20, customer_id: 'c9' }, error: null }) });
        const s = flow({ step: 'final', items: [item], name: 'Juan', address: 'Col. Escalón 1' });
        const r = row({ body: 'confirmar', conversation_state: { flow: s, bot_rev: 5 } });
        await run(created, r);
        await run(existing, r);
        expect(bodies(existing)).toEqual(bodies(created));
        expect(existing.calls('whatsapp_bot_place_order')[0].p_flow_id).toBe(FID);
    });

    it('lookup_store_order: Pedido: 123 no encontrado -> 3b + saludo (2 ciclos de efectos)', async () => {
        const h = harness();
        await run(h, row({ body: 'Hola! Pedido: 123' }));
        expect(h.calls('whatsapp_bot_find_store_order')).toEqual([{ p_tenant_id: TENANT, p_conversation_id: 'conv-1', p_order_number: '123' }]);
        expect(bodies(h)[0]).toContain('No encontramos el pedido');
        expect(bodies(h)[1]).toMatch(/producto/i);
    });

    it('3a encontrado y consentimientos sin responder: recibido + pregunta (a)', async () => {
        const h = harness({ whatsapp_bot_find_store_order: () => ({ data: { found: true, order_number: 123 }, error: null }) });
        await run(h, row({ body: 'Pedido: 123' }));
        expect(bodies(h)[0]).toContain('¡Recibimos tu pedido N.º 123! ✅');
        expect(bodies(h)[1]).toMatch(/avisos/);
    });

    it('record_consent: SI a (a) registra utility opted_in con wamid como evidencia', async () => {
        const h = harness();
        const s = flow({ step: 'ask_updates', order: { id: 'o1', number: '77' } });
        await run(h, row({ wamid: 'wamid.S1', body: 'SI', customer_id: 'c9', conversation_state: { flow: s, bot_rev: 2 } }));
        expect(h.calls('whatsapp_record_consent')).toEqual([{
            p_tenant_id: TENANT, p_customer_id: 'c9', p_wa_id: '50370000000', p_category: 'utility', p_status: 'opted_in', p_wamid: 'wamid.S1', p_user_id: null,
        }]);
        expect((h.calls('whatsapp_bot_save_flow')[0].p_flow as FlowState).step).toBe('ask_reminders');
    });

    it('NO a (a) registra minimal; sin cliente no registra minimal (guard SQL) y lo avisa', async () => {
        const h = harness();
        const s = flow({ step: 'ask_updates' });
        await run(h, row({ body: 'no', customer_id: null, conversation_state: { flow: s, bot_rev: 2 } }));
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
        expect(h.logs.some((l) => l.level === 'WARN')).toBe(true);
    });

    it('SW001 al confirmar: vuelve al resumen con "No alcanza" y guarda el flujo', async () => {
        const h = harness({ whatsapp_bot_place_order: () => ({ data: null, error: { code: 'SW001', message: 'stock k1' } }) });
        const s = flow({ step: 'final', items: [item], name: 'Juan', address: 'Col. Escalón 1' });
        await run(h, row({ body: 'confirmar', conversation_state: { flow: s, bot_rev: 1 } }));
        expect(bodies(h)[0]).toContain('No alcanza Aguacate 1');
        expect((h.calls('whatsapp_bot_save_flow')[0].p_flow as FlowState).step).toBe('summary');
    });

    it('SG003: vuelve a pedir la direccion (save con ask_address)', async () => {
        const h = harness({ whatsapp_bot_place_order: () => ({ data: null, error: { code: 'SG003' } }) });
        const s = flow({ step: 'final', items: [item], name: 'Juan', address: 'Col. Escalón 1' });
        await run(h, row({ body: 'confirmar', conversation_state: { flow: s, bot_rev: 1 } }));
        expect((h.calls('whatsapp_bot_save_flow')[0].p_flow as FlowState).step).toBe('ask_address');
        expect(bodies(h)[0]).toMatch(/5 y 300/);
    });
    it('SG002: sin telefono, flujo cerrado y mensaje claro', async () => {
        const h = harness({ whatsapp_bot_place_order: () => ({ data: null, error: { code: 'SG002' } }) });
        const s = flow({ step: 'final', items: [item], name: 'Juan', address: 'Col. Escalón 1' });
        await run(h, row({ body: 'confirmar', conversation_state: { flow: s, bot_rev: 1 } }));
        expect(h.calls('whatsapp_bot_save_flow')[0].p_flow).toBeNull();
        expect(bodies(h)[0]).toMatch(/número de teléfono/);
    });
    it.each(['SG004', 'SG005', 'SW008'])('%s: disculpa fija y flujo cerrado (save con null)', async (code) => {
        const h = harness({ whatsapp_bot_place_order: () => ({ data: null, error: { code } }) });
        const s = flow({ step: 'final', items: [item], name: 'Juan', address: 'Col. Escalón 1' });
        await run(h, row({ body: 'confirmar', conversation_state: { flow: s, bot_rev: 1 } }));
        expect(h.calls('whatsapp_bot_save_flow')[0].p_flow).toBeNull();
        expect(bodies(h)[0]).toMatch(/lo sentimos/i);
    });
});

describe('runner - CAS (D2)', () => {
    it('conflicto: recarga con get_state, reejecuta UNA vez y encola una sola vez', async () => {
        let saves = 0;
        const h = harness({
            whatsapp_bot_save_flow: () => ({ data: ++saves > 1, error: null }),
            whatsapp_bot_get_state: () => ({ data: { flow: flow(), bot_rev: 7 }, error: null }),
        });
        await run(h, row({ body: 'aguacate', conversation_state: { flow: flow(), bot_rev: 4 } }));
        expect(h.calls('whatsapp_bot_get_state')).toEqual([{ p_conversation_id: 'conv-1' }]);
        expect(h.calls('whatsapp_bot_save_flow').map((a) => a.p_expected_rev)).toEqual([4, 7]);
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(1);
        // efectos idempotentes (lectura) se repiten; el pedido no se toca
        expect(h.calls('whatsapp_bot_search_products')).toHaveLength(2);
    });

    it('dos conflictos seguidos: descarta, WARN y NO encola nada', async () => {
        const h = harness({ whatsapp_bot_save_flow: () => ({ data: false, error: null }) });
        const n = await run(h, row({ body: 'aguacate', conversation_state: { flow: flow(), bot_rev: 4 } }));
        expect(n).toBe(0);
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(0);
        expect(h.logs.some((l) => l.level === 'WARN')).toBe(true);
    });

    it('conflicto con replay de CONFIRMAR: place_order se repite con el MISMO fid (idempotente)', async () => {
        let saves = 0;
        const s = flow({ step: 'final', items: [item], name: 'Juan', address: 'Col. Escalón 1' });
        const h = harness({
            whatsapp_bot_save_flow: () => ({ data: ++saves > 1, error: null }),
            whatsapp_bot_get_state: () => ({ data: { flow: s, bot_rev: 6 }, error: null }),
        });
        await run(h, row({ body: 'confirmar', conversation_state: { flow: s, bot_rev: 5 } }));
        const ids = h.calls('whatsapp_bot_place_order').map((a) => a.p_flow_id);
        expect(ids).toEqual([FID, FID]);
    });

    it('mapa en memoria: dos mensajes del mismo contacto en el lote no bifurcan el estado', async () => {
        const h = harness();
        await run(h, row({ wamid: 'wamid.M1', body: 'aguacate', conversation_state: { flow: flow(), bot_rev: 4 } }));
        // 2do mensaje: la fila reclamada trae el estado VIEJO; el runner debe usar el del cache (pick, rev 5)
        await run(h, row({ wamid: 'wamid.M2', body: '1', conversation_state: { flow: flow(), bot_rev: 4 } }));
        const saves = h.calls('whatsapp_bot_save_flow');
        expect(saves[1].p_expected_rev).toBe(5);
        expect((saves[1].p_flow as FlowState).step).toBe('qty');
        expect(bodies(h)[1]).toMatch(/cajas/);
    });

    it('flujo vencido (>24 h) en la fila: se trata como ausente y arranca uno nuevo', async () => {
        const h = harness();
        const old = flow({ step: 'summary', items: [item], updated_at: new Date(NOW.getTime() - 25 * 3600_000).toISOString() });
        await run(h, row({ body: 'confirmar', conversation_state: { flow: old, bot_rev: 9 } }));
        expect(h.calls('whatsapp_bot_context')).toHaveLength(1);
        expect((h.calls('whatsapp_bot_save_flow')[0].p_flow as FlowState).items).toEqual([]);
    });
});

describe('runner - errores (7.5)', () => {
    it('fallo de un RPC de efecto: respuesta generica segura, flujo intacto (sin save), WARN, no lanza', async () => {
        const h = harness({ whatsapp_bot_search_products: () => ({ data: null, error: { code: 'XX000', message: 'tel 50370000000' } }) });
        await expect(run(h, row({ body: 'aguacate', conversation_state: { flow: flow(), bot_rev: 4 } }))).resolves.toBeTypeOf('number');
        expect(h.calls('whatsapp_bot_save_flow')).toHaveLength(0);
        expect(bodies(h)).toHaveLength(1);
        expect(bodies(h)[0]).toMatch(/problema/i);
        expect(h.calls('whatsapp_enqueue_outbound')[0]).toMatchObject({ p_event_type: 'bot_error', p_dedupe_key: 'bot_error:wamid.a1' });
        const dump = JSON.stringify(h.logs);
        expect(h.logs.some((l) => l.level === 'WARN')).toBe(true);
        expect(dump).not.toContain('50370000000');
    });

    it('excepcion lanzada por rpc tambien se contiene', async () => {
        const h = harness({ whatsapp_bot_context: () => { throw new Error('db down'); } });
        await expect(run(h, row())).resolves.toBeTypeOf('number');
        expect(h.calls('whatsapp_bot_save_flow')).toHaveLength(0);
    });

    it('fallo de enqueue no lanza y se loguea', async () => {
        const h = harness({ whatsapp_enqueue_outbound: () => ({ data: null, error: { code: 'XX000' } }) });
        await expect(run(h, row())).resolves.toBe(0);
        expect(h.logs.some((l) => l.level === 'WARN')).toBe(true);
    });

    it('fallo del save: no encola respuestas (el estado no quedo persistido)', async () => {
        const h = harness({ whatsapp_bot_save_flow: () => ({ data: null, error: { code: 'XX000' } }) });
        await run(h, row());
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(0);
    });

    it('logs sin cuerpo ni telefono completo', async () => {
        const h = harness({ whatsapp_bot_save_flow: () => ({ data: false, error: null }) });
        await run(h, row({ body: 'mensaje secreto', conversation_state: { flow: flow(), bot_rev: 1 } }));
        const dump = JSON.stringify(h.logs);
        expect(dump).not.toContain('mensaje secreto');
        expect(dump).not.toContain('50370000000');
    });
});
