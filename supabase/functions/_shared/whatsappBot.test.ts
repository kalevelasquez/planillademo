// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
    OPT_IN_CONFIRM_TEXT, OPT_OUT_CONFIRM_TEXT, handleInbound, type ClaimedInboundRow, type WhatsAppBotDeps,
} from './whatsappBot.ts';
import type { LogEntry } from './guestOrder.ts';
import type { BotContext, CartItem, FlowState, ProductOption } from './whatsappOrderFlow.ts';

const TENANT = '00000000-0000-0000-0000-0000000000a1';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FID = '33333333-3333-4333-8333-333333333333';
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

function claimRow(over: Partial<ClaimedInboundRow> = {}): ClaimedInboundRow {
    return {
        message_id: 'm1', wamid: 'wamid.ABC1', wa_id: '50370000000', user_id: null, body: 'hola',
        conversation_id: 'conv-1', customer_id: 'cust-1', conversation_state: {}, has_consent_rows: false,
        ...over,
    };
}

const flow = (over: Partial<FlowState> = {}): FlowState => ({
    v: 1, fid: FID, step: 'qty', updated_at: hoursAgo(1), known: false, items: [], askUtility: true, askMarketing: true, retries: 0,
    selected: { product_key: 'k1', name: 'Aguacate', caliber: null, quality: null, sale_unit: 'caja', price: 10, available: 9 }, ...over,
});

function harness(rows: ClaimedInboundRow[], opts: { enqueue?: unknown; kick?: () => Promise<void>; ctx?: unknown } = {}) {
    const logs: LogEntry[] = [];
    const rpc = vi.fn(async (fn: string, _args: Record<string, unknown>) => {
        void _args;
        if (fn === 'whatsapp_bot_claim_inbound') return { data: rows, error: null };
        if (fn === 'whatsapp_enqueue_outbound') return { data: opts.enqueue ?? { enqueued: true, id: 'o1', reason: null }, error: null };
        if (fn === 'whatsapp_bot_context') return { data: opts.ctx ?? { customer: null, wa_id: '50370000000', utility: null, marketing: null }, error: null };
        if (fn === 'whatsapp_bot_save_flow') return { data: true, error: null };
        if (fn === 'whatsapp_bot_find_store_order') return { data: { found: false }, error: null };
        return { data: true, error: null };
    });
    const kickSender = opts.kick ? vi.fn(opts.kick) : vi.fn(async () => {});
    const deps: WhatsAppBotDeps = { rpc, now: () => NOW, log: (e) => logs.push(e), kickSender };
    const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => (c as unknown as [string, Record<string, unknown>])[1]);
    const bodies = () => calls('whatsapp_enqueue_outbound').map((a) => (a.p_payload as { body: string }).body);
    return { deps, rpc, kickSender, logs, calls, bodies };
}

const run = (h: ReturnType<typeof harness>, wamids = ['wamid.ABC1']) => handleInbound(h.deps, { tenantId: TENANT, wamids });

describe('handleInbound - claim', () => {
    it('claim vacio (reintento de Meta) -> no-op sin consentimientos ni respuestas ni kick', async () => {
        const h = harness([]);
        expect(await run(h)).toEqual({ claimed: 0, enqueued: 0 });
        expect(h.rpc).toHaveBeenCalledTimes(1);
        expect(h.rpc).toHaveBeenCalledWith('whatsapp_bot_claim_inbound', { p_tenant_id: TENANT, p_wamids: ['wamid.ABC1'] });
        expect(h.kickSender).not.toHaveBeenCalled();
    });

    it('error del claim -> {0,0} y WARN (no lanza)', async () => {
        const h = harness([]);
        h.rpc.mockImplementationOnce(async () => ({ data: null, error: { code: 'XX000' } }) as never);
        expect(await run(h)).toEqual({ claimed: 0, enqueued: 0 });
        expect(h.logs.some((l) => l.level === 'WARN' || l.level === 'ERROR')).toBe(true);
    });
});

describe('handleInbound - baja (D5 prioridad 1)', () => {
    it.each(['BAJA', 'stop', 'Parar', 'cancelar'])('"%s" con cliente -> opt-out marketing+utility y confirmacion', async (body) => {
        const h = harness([claimRow({ body })]);
        const r = await run(h);
        const rec = h.calls('whatsapp_record_consent');
        expect(rec).toHaveLength(2);
        expect(rec.map((a) => a.p_category).sort()).toEqual(['marketing', 'utility']);
        for (const a of rec) {
            expect(a).toMatchObject({
                p_tenant_id: TENANT, p_customer_id: 'cust-1', p_wa_id: '50370000000', p_status: 'opted_out', p_wamid: 'wamid.ABC1', p_user_id: null,
            });
        }
        const enq = h.calls('whatsapp_enqueue_outbound');
        expect(enq).toHaveLength(1);
        expect(enq[0]).toMatchObject({
            p_tenant_id: TENANT, p_event_type: 'consent_optout', p_dedupe_key: 'consent_optout:wamid.abc1', p_to_wa_id: '50370000000',
            p_kind: 'text', p_payload: { body: OPT_OUT_CONFIRM_TEXT }, p_customer_id: 'cust-1', p_category: 'service',
        });
        expect(r).toEqual({ claimed: 1, enqueued: 1 });
    });

    it('baja sin cliente enlazado -> igual registra por wa_id (customer null)', async () => {
        const h = harness([claimRow({ body: 'BAJA', customer_id: null })]);
        await run(h);
        const rec = h.calls('whatsapp_record_consent');
        expect(rec).toHaveLength(2);
        expect(rec[0]).toMatchObject({ p_customer_id: null, p_wa_id: '50370000000', p_status: 'opted_out' });
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(1);
    });

    it('contacto solo BSUID: pasa p_user_id a record_consent y a la confirmacion', async () => {
        const h = harness([claimRow({ body: 'BAJA', customer_id: null, wa_id: null, user_id: 'CO.123' })]);
        await run(h);
        for (const a of h.calls('whatsapp_record_consent')) expect(a).toMatchObject({ p_wa_id: null, p_user_id: 'CO.123' });
        expect(h.calls('whatsapp_enqueue_outbound')[0]).toMatchObject({ p_to_wa_id: null, p_to_user_id: 'CO.123' });
    });

    it.each(['baja', 'CANCELAR'])('"%s" dentro de un flujo activo: opt-out x2, flujo descartado (save null con la rev actual)', async (body) => {
        const h = harness([claimRow({ body, conversation_state: { flow: flow(), bot_rev: 4 } })]);
        await run(h);
        expect(h.calls('whatsapp_record_consent')).toHaveLength(2);
        expect(h.calls('whatsapp_bot_save_flow')).toEqual([{ p_conversation_id: 'conv-1', p_expected_rev: 4, p_flow: null }]);
        expect(h.bodies()).toEqual([OPT_OUT_CONFIRM_TEXT]);
        expect(h.calls('whatsapp_bot_context')).toHaveLength(0);
    });

    it('opt-out sin flujo no toca el estado del flujo', async () => {
        const h = harness([claimRow({ body: 'BAJA' })]);
        await run(h);
        expect(h.calls('whatsapp_bot_save_flow')).toHaveLength(0);
    });

    it('opt-out: si falla limpiar el flujo igual confirma y no lanza', async () => {
        const h = harness([claimRow({ body: 'BAJA', conversation_state: { flow: flow(), bot_rev: 4 } })]);
        const base = h.rpc.getMockImplementation()!;
        h.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
            if (fn === 'whatsapp_bot_save_flow') throw new Error('db down');
            return base(fn, args as never);
        });
        const r = await run(h);
        expect(r.enqueued).toBe(1);
        expect(h.logs.some((l) => l.level === 'WARN')).toBe(true);
    });
});

describe('handleInbound - SI legado de 2a (transicion)', () => {
    it('sin flujo + consent_prompt_at <24 h + cliente -> opted_in x2 y confirmacion (2a)', async () => {
        const h = harness([claimRow({ body: 'Sí', conversation_state: { consent_prompt_at: hoursAgo(2) } })]);
        const r = await run(h);
        const rec = h.calls('whatsapp_record_consent');
        expect(rec).toHaveLength(2);
        for (const a of rec) expect(a).toMatchObject({ p_status: 'opted_in', p_customer_id: 'cust-1', p_wamid: 'wamid.ABC1' });
        expect(h.calls('whatsapp_enqueue_outbound')[0]).toMatchObject({
            p_event_type: 'consent_optin', p_dedupe_key: 'consent_optin:wamid.abc1', p_payload: { body: OPT_IN_CONFIRM_TEXT },
        });
        expect(r.enqueued).toBe(1);
        expect(h.calls('whatsapp_bot_context')).toHaveLength(0);
    });

    it('SI sin pregunta pendiente (sin prompt 2a ni flujo): no registra nada; es entrada plana -> saludo', async () => {
        const h = harness([claimRow({ body: 'SI' })]);
        expect(await run(h)).toEqual({ claimed: 1, enqueued: 1 });
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
        expect(h.calls('whatsapp_enqueue_outbound')[0]).toMatchObject({ p_event_type: 'bot_reply' });
    });

    it('SI con prompt de hace >24 h: no registra consentimiento', async () => {
        const h = harness([claimRow({ body: 'SI', conversation_state: { consent_prompt_at: hoursAgo(25) } })]);
        await run(h);
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
    });

    it('SI con prompt reciente pero sin cliente: no registra (opt-in exige cliente)', async () => {
        const h = harness([claimRow({ body: 'SI', customer_id: null, conversation_state: { consent_prompt_at: hoursAgo(1) } })]);
        await run(h);
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
    });

    it('con flujo activo, el prompt 2a viejo NO gana: SI en qty es entrada del flujo (nada de consentimiento)', async () => {
        const h = harness([claimRow({ body: 'SI', conversation_state: { consent_prompt_at: hoursAgo(1), flow: flow(), bot_rev: 2 } })]);
        await run(h);
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
        expect(h.calls('whatsapp_enqueue_outbound')[0]).toMatchObject({ p_event_type: 'bot_reply' });
        expect((h.calls('whatsapp_bot_save_flow')[0].p_flow as FlowState).step).toBe('qty');
    });
});

describe('handleInbound - sin prompt de consentimiento en el primer contacto (2b)', () => {
    it('primer mensaje: se responde el saludo del flujo; NO hay consent_prompt ni mark_prompted', async () => {
        const h = harness([claimRow({ customer_id: null })]);
        const r = await run(h);
        expect(r).toEqual({ claimed: 1, enqueued: 1 });
        const enq = h.calls('whatsapp_enqueue_outbound');
        expect(enq).toHaveLength(1);
        expect(enq[0]).toMatchObject({ p_event_type: 'bot_reply', p_dedupe_key: 'bot_reply:wamid.abc1:0' });
        expect(h.bodies()[0]).toMatch(/producto/i);
        expect(h.bodies()[0]).not.toMatch(/recordatorios|SI para aceptar/i);
        expect(h.calls('whatsapp_bot_mark_prompted')).toHaveLength(0);
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
    });

    it('cliente sin consentimientos (has_consent_rows=false) tampoco recibe el prompt 2a', async () => {
        const h = harness([claimRow({ has_consent_rows: false, customer_id: 'cust-1' })], {
            ctx: { customer: { id: 'cust-1', name: 'Ana', address: null, status: 'active' }, wa_id: '503', utility: null, marketing: null },
        });
        await run(h);
        expect(h.calls('whatsapp_enqueue_outbound').every((a) => a.p_event_type !== 'consent_prompt')).toBe(true);
        expect(h.bodies()[0]).toContain('Ana');
    });
});

describe('handleInbound - despacho del flujo (D5)', () => {
    it('SALIR en flujo activo: descarta sin escribir consentimientos', async () => {
        const h = harness([claimRow({ body: 'salir', conversation_state: { flow: flow({ items: [{ product_key: 'k1', quantity: 1 } as unknown as CartItem] }), bot_rev: 3 } })]);
        await run(h);
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
        expect(h.calls('whatsapp_bot_save_flow')).toEqual([{ p_conversation_id: 'conv-1', p_expected_rev: 3, p_flow: null }]);
        expect(h.bodies()[0]).toMatch(/descart/i);
    });

    it('pregunta de consentimiento pendiente: SI registra utility opted_in con evidencia', async () => {
        const h = harness([claimRow({ body: 'SI', wamid: 'wamid.S9', conversation_state: { flow: flow({ step: 'ask_updates' }), bot_rev: 6 } })]);
        await run(h);
        expect(h.calls('whatsapp_record_consent')).toEqual([expect.objectContaining({ p_category: 'utility', p_status: 'opted_in', p_wamid: 'wamid.S9', p_customer_id: 'cust-1' })]);
    });

    it('"Pedido: 123" como primer mensaje: consulta el pedido y, si no es del cliente, responde 3b + saludo', async () => {
        const h = harness([claimRow({ body: 'Hola! Pedido: 123', customer_id: null })]);
        await run(h);
        expect(h.calls('whatsapp_bot_find_store_order')).toEqual([{ p_tenant_id: TENANT, p_conversation_id: 'conv-1', p_order_number: '123' }]);
        expect(h.bodies()[0]).toContain('No encontramos el pedido');
        expect(h.bodies()[1]).toMatch(/producto/i);
    });

    it('3a encontrado: recibido y NO crea nada', async () => {
        const h = harness([claimRow({ body: 'Pedido: 9' })], {});
        const base = h.rpc.getMockImplementation()!;
        h.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) =>
            fn === 'whatsapp_bot_find_store_order' ? { data: { found: true, order_number: 9 }, error: null } : base(fn, args as never));
        await run(h);
        expect(h.bodies()[0]).toContain('¡Recibimos tu pedido N.º 9! ✅');
        expect(h.calls('whatsapp_bot_place_order')).toHaveLength(0);
    });

    it('telefono ambiguo (el contexto lo marca): el bot queda en silencio, sin estado ni respuestas', async () => {
        const h = harness([claimRow({ customer_id: null })], { ctx: { customer: null, wa_id: '503', utility: null, marketing: null, ambiguous: true } });
        const r = await run(h);
        expect(r).toEqual({ claimed: 1, enqueued: 0 });
        expect(h.calls('whatsapp_bot_save_flow')).toHaveLength(0);
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(0);
    });

    it('flujo de hace 25 h (abandonado): se descarta en silencio y el mensaje inicia uno nuevo; no crea pedido', async () => {
        const old = flow({ step: 'final', items: [{ product_key: 'k1', quantity: 1 } as unknown as CartItem], name: 'Juan', address: 'Col. X 123', updated_at: hoursAgo(25) });
        const h = harness([claimRow({ body: 'confirmar', conversation_state: { flow: old, bot_rev: 8 } })]);
        await run(h);
        expect(h.calls('whatsapp_bot_place_order')).toHaveLength(0);
        expect(h.calls('whatsapp_bot_context')).toHaveLength(1);
        expect(h.bodies()[0]).toMatch(/producto/i);
    });
});

describe('handleInbound - kick del sender (best effort)', () => {
    it('se invoca una sola vez cuando hubo al menos un encolado', async () => {
        const h = harness([claimRow({ body: 'BAJA' }), claimRow({ wamid: 'wamid.ABC2', body: 'BAJA', conversation_id: 'conv-2', customer_id: 'cust-2' })]);
        await run(h, ['wamid.ABC1', 'wamid.ABC2']);
        expect(h.kickSender).toHaveBeenCalledTimes(1);
    });

    it('no se invoca si no se encolo nada', async () => {
        const h = harness([claimRow()], { enqueue: { enqueued: false, id: null, reason: 'disabled' } });
        expect(await run(h)).toEqual({ claimed: 1, enqueued: 0 });
        expect(h.kickSender).not.toHaveBeenCalled();
    });

    it('un fallo del kick se traga y se loguea sin propagarse', async () => {
        const h = harness([claimRow({ body: 'BAJA' })], { kick: async () => { throw new Error('kick down'); } });
        await expect(run(h)).resolves.toEqual({ claimed: 1, enqueued: 1 });
        expect(h.logs.some((l) => l.level === 'WARN')).toBe(true);
    });

    it('sin kickSender configurado no falla', async () => {
        const h = harness([claimRow({ body: 'BAJA' })]);
        const deps = { ...h.deps, kickSender: undefined };
        await expect(handleInbound(deps, { tenantId: TENANT, wamids: ['wamid.ABC1'] })).resolves.toEqual({ claimed: 1, enqueued: 1 });
    });
});

describe('handleInbound - robustez y privacidad', () => {
    it('un error en una fila no impide procesar las demas', async () => {
        const h = harness([claimRow({ body: 'BAJA' }), claimRow({ wamid: 'wamid.ABC2', body: 'BAJA', customer_id: 'cust-2' })]);
        const base = h.rpc.getMockImplementation()!;
        let first = true;
        h.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
            if (fn === 'whatsapp_record_consent' && first) { first = false; throw new Error('db down'); }
            return base(fn, args as never);
        });
        const r = await run(h, ['wamid.ABC1', 'wamid.ABC2']);
        expect(r.claimed).toBe(2);
        expect(r.enqueued).toBe(1);
    });

    it('los logs no contienen telefono completo ni el cuerpo', async () => {
        const h = harness([claimRow({ body: 'BAJA' })], { kick: async () => { throw new Error('x'); } });
        await run(h);
        const dump = JSON.stringify(h.logs);
        expect(dump).not.toContain('50370000000');
        expect(dump).not.toContain('BAJA');
    });
});

// ---------------------------------------------------------------------------------------------------------------
// Conversaciones completas contra una "base" en memoria que modela claim + CAS (task 9.5)
// ---------------------------------------------------------------------------------------------------------------
const CATALOG: ProductOption[] = [
    { product_key: 'k1', name: 'Aguacate Hass', caliber: '4', quality: 'Premium', sale_unit: 'caja', price: 12, available: 20 },
    { product_key: 'k2', name: 'Aguacate Criollo', caliber: '5', quality: 'Estandar', sale_unit: 'bolsa', price: 8, available: 2 },
];

class FakeChat {
    state: Record<string, unknown> = {};
    rev = 0;
    customerId: string | null = null;
    seq = 0;
    saveFailures = 0;
    orders: unknown[] = [];
    consents: Record<string, unknown>[] = [];
    out: string[] = [];
    placed = new Map<string, unknown>();
    ctx: BotContext;
    constructor(ctx: BotContext) {
        this.ctx = ctx;
    }

    deps(): WhatsAppBotDeps {
        const self = this;
        return {
            now: () => NOW,
            log: () => {},
            newId: () => FID,
            rpc: async (fn: string, a: Record<string, unknown>) => {
                switch (fn) {
                    case 'whatsapp_bot_claim_inbound': return { data: [self.row(String(a.p_wamids as string[]))], error: null };
                    case 'whatsapp_bot_context': return { data: self.ctx, error: null };
                    case 'whatsapp_bot_search_products': return { data: CATALOG, error: null };
                    case 'whatsapp_bot_alternatives': return { data: [CATALOG[0]], error: null };
                    case 'whatsapp_bot_find_store_order': return { data: { found: false }, error: null };
                    case 'whatsapp_bot_get_state': return { data: { flow: self.state.flow ?? null, bot_rev: self.rev }, error: null };
                    case 'whatsapp_bot_save_flow': {
                        if (self.saveFailures > 0) { self.saveFailures--; self.rev++; return { data: false, error: null }; }
                        if (a.p_expected_rev !== self.rev) return { data: false, error: null };
                        self.state = { ...self.state, flow: a.p_flow };
                        if (a.p_flow === null) delete self.state.flow;
                        self.rev++;
                        return { data: true, error: null };
                    }
                    case 'whatsapp_bot_place_order': {
                        const key = String(a.p_flow_id);
                        if (!self.placed.has(key)) {
                            self.orders.push(a);
                            self.customerId = self.customerId ?? 'cust-new';
                            self.placed.set(key, { result: 'created', order_id: 'o1', order_number: 501, total: 24, customer_id: self.customerId });
                            return { data: self.placed.get(key), error: null };
                        }
                        return { data: { ...(self.placed.get(key) as object), result: 'existing' }, error: null };
                    }
                    case 'whatsapp_record_consent': self.consents.push(a); return { data: true, error: null };
                    case 'whatsapp_enqueue_outbound':
                        self.out.push((a.p_payload as { body: string }).body);
                        return { data: { enqueued: true, id: 'x', reason: null }, error: null };
                    default: return { data: true, error: null };
                }
            },
        };
    }

    row(wamid: string): ClaimedInboundRow {
        const body = this.nextBody;
        return {
            message_id: wamid, wamid, wa_id: '50370000000', user_id: null, body, conversation_id: 'conv-1', customer_id: this.customerId ?? this.ctx.customer?.id ?? null,
            conversation_state: JSON.parse(JSON.stringify({ ...this.state, bot_rev: this.rev })), has_consent_rows: false,
        };
    }
    nextBody = '';

    async say(text: string): Promise<string[]> {
        this.nextBody = text;
        const before = this.out.length;
        await handleInbound(this.deps(), { tenantId: TENANT, wamids: [`wamid.${++this.seq}`] });
        return this.out.slice(before);
    }
}

describe('conversaciones completas (9.5)', () => {
    it('E1: cliente nuevo pide, confirma dos veces, da nombre/direccion y responde SI/NO a los consentimientos', async () => {
        const c = new FakeChat({ customer: null, wa_id: '50370000000', utility: null, marketing: null });
        expect((await c.say('hola'))[0]).toMatch(/producto/i);
        expect((await c.say('aguacate'))[0]).toContain('1. Aguacate Hass 4 Premium — aprox. $12.00 por caja');
        expect((await c.say('1'))[0]).toMatch(/cajas/);
        expect((await c.say('2'))[0]).toContain('2 cajas');
        const summary = (await c.say('no'))[0];
        expect(summary).toContain('Total aproximado: $24.00');
        expect((await c.say('confirmar'))[0]).toMatch(/nombre/i);
        expect((await c.say('Juan Pérez'))[0]).toMatch(/dirección/i);
        const final = (await c.say('Col. Escalón, calle 5 #10'))[0];
        expect(final).toContain('Juan Pérez');
        expect(c.orders).toHaveLength(0); // aun no hay pedido hasta el 2do CONFIRMAR
        const done = await c.say('CONFIRMAR');
        expect(done[0]).toContain('N.º 501');
        expect(done[1]).toMatch(/avisos/);
        expect(c.orders).toHaveLength(1);
        expect(c.orders[0]).toMatchObject({
            p_flow_id: FID, p_items: [{ product_key: 'k1', quantity: 2 }], p_name: 'Juan Pérez', p_delivery_address: 'Col. Escalón, calle 5 #10',
        });
        const b = await c.say('SI');
        expect(b[0]).toMatch(/Gracias/);
        expect(b[1]).toMatch(/recordatorios/);
        await c.say('no');
        expect(c.consents).toEqual([
            expect.objectContaining({ p_category: 'utility', p_status: 'opted_in', p_customer_id: 'cust-new' }),
            expect.objectContaining({ p_category: 'marketing', p_status: 'opted_out', p_customer_id: 'cust-new' }),
        ]);
        expect(c.state.flow).toBeUndefined(); // flujo cerrado
    });

    it('E2: cliente conocido, saludo por nombre, usa la direccion guardada ("1"); consentimientos ya respondidos no se preguntan', async () => {
        const c = new FakeChat({
            customer: { id: 'cust-9', name: 'Ana Pérez', address: 'Col. Médica 77', status: 'active' }, wa_id: '50370000000', utility: 'opted_in', marketing: 'opted_in',
        });
        expect((await c.say('hola'))[0]).toContain('Ana');
        await c.say('aguacate');
        await c.say('1');
        await c.say('3');
        await c.say('no');
        const addr = (await c.say('confirmar'))[0];
        expect(addr).toContain('Col. Médica 77');
        expect(addr).not.toMatch(/nombre/i);
        await c.say('1');
        const done = await c.say('confirmar');
        expect(done).toHaveLength(1);
        expect(done[0]).toContain('N.º 501');
        expect(c.orders[0]).toMatchObject({ p_name: 'Ana Pérez', p_delivery_address: 'Col. Médica 77' });
        expect(c.consents).toHaveLength(0);
    });

    it('CONFIRMAR final repetido (mismo wamid reentregado / reintento): un solo pedido', async () => {
        const c = new FakeChat({ customer: null, wa_id: '50370000000', utility: 'opted_in', marketing: 'opted_in' });
        for (const t of ['hola', 'aguacate', '1', '1', 'no', 'confirmar', 'Juan Pérez', 'Col. Escalón 123']) await c.say(t);
        await c.say('confirmar');
        // el cliente reenvia CONFIRMAR: el flujo ya se cerro (sin consent) -> arranca flujo nuevo, nunca un 2do pedido
        await c.say('confirmar');
        expect(c.orders).toHaveLength(1);
    });

    it('conflicto CAS a mitad de la conversacion: recarga, reejecuta y responde una sola vez', async () => {
        const c = new FakeChat({ customer: null, wa_id: '50370000000', utility: null, marketing: null });
        await c.say('hola');
        c.saveFailures = 1; // otro proceso adelanto la rev: el 1er save pierde
        const out = await c.say('aguacate');
        expect(out).toHaveLength(1);
        expect(out[0]).toContain('1. Aguacate Hass');
        expect((c.state.flow as FlowState).step).toBe('pick');
    });

    it('stock corto en E1: ofrece alternativas y no agrega nada', async () => {
        const c = new FakeChat({ customer: null, wa_id: '50370000000', utility: null, marketing: null });
        await c.say('hola');
        await c.say('aguacate');
        await c.say('2'); // Criollo, disponible 2 bolsas
        const out = (await c.say('5'))[0];
        expect(out).toMatch(/Solo hay 2 bolsas/);
        expect(out).toContain('1. Aguacate Criollo');
        expect(out).toContain('2. Aguacate Hass');
    });
});
