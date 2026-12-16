// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
    OPT_IN_CONFIRM_TEXT, OPT_OUT_CONFIRM_TEXT, PROMPT_TEXT, handleInbound, type ClaimedInboundRow, type WhatsAppBotDeps,
} from './whatsappBot.ts';
import type { LogEntry } from './guestOrder.ts';

const TENANT = '00000000-0000-0000-0000-0000000000a1';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

function claimRow(over: Partial<ClaimedInboundRow> = {}): ClaimedInboundRow {
    return {
        message_id: 'm1', wamid: 'wamid.ABC1', wa_id: '50370000000', user_id: null, body: 'hola',
        conversation_id: 'conv-1', customer_id: 'cust-1', conversation_state: {}, has_consent_rows: false,
        ...over,
    };
}

function harness(rows: ClaimedInboundRow[], opts: { enqueue?: unknown; kick?: () => Promise<void> } = {}) {
    const logs: LogEntry[] = [];
    const rpc = vi.fn(async (fn: string) => {
        if (fn === 'whatsapp_bot_claim_inbound') return { data: rows, error: null };
        if (fn === 'whatsapp_enqueue_outbound') return { data: opts.enqueue ?? { enqueued: true, id: 'o1', reason: null }, error: null };
        return { data: true, error: null };
    });
    const kickSender = opts.kick ? vi.fn(opts.kick) : vi.fn(async () => {});
    const deps: WhatsAppBotDeps = { rpc, now: () => NOW, log: (e) => logs.push(e), kickSender };
    const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => (c as unknown as [string, Record<string, unknown>])[1]);
    return { deps, rpc, kickSender, logs, calls };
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

describe('handleInbound - baja', () => {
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
});

describe('handleInbound - alta (SI)', () => {
    it('SI con prompt de hace <24 h y cliente -> opted_in x2 y confirmacion', async () => {
        const h = harness([claimRow({ body: 'Sí', conversation_state: { consent_prompt_at: hoursAgo(2) } })]);
        const r = await run(h);
        const rec = h.calls('whatsapp_record_consent');
        expect(rec).toHaveLength(2);
        for (const a of rec) expect(a).toMatchObject({ p_status: 'opted_in', p_customer_id: 'cust-1', p_wamid: 'wamid.ABC1' });
        expect(h.calls('whatsapp_enqueue_outbound')[0]).toMatchObject({
            p_event_type: 'consent_optin', p_dedupe_key: 'consent_optin:wamid.abc1', p_payload: { body: OPT_IN_CONFIRM_TEXT },
        });
        expect(r.enqueued).toBe(1);
    });

    it('SI sin prompt previo -> no hace nada', async () => {
        const h = harness([claimRow({ body: 'SI' })]);
        expect(await run(h)).toEqual({ claimed: 1, enqueued: 0 });
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(0);
    });

    it('SI con prompt de hace >24 h -> no hace nada', async () => {
        const h = harness([claimRow({ body: 'SI', conversation_state: { consent_prompt_at: hoursAgo(25) } })]);
        await run(h);
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
    });

    it('SI con prompt reciente pero sin cliente -> no hace nada (opt-in exige cliente)', async () => {
        const h = harness([claimRow({ body: 'SI', customer_id: null, conversation_state: { consent_prompt_at: hoursAgo(1) } })]);
        await run(h);
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(0);
    });
});

describe('handleInbound - prompt automatico', () => {
    it('otro texto + cliente + sin consentimientos + sin prompt -> encola prompt y marca', async () => {
        const h = harness([claimRow()]);
        const r = await run(h);
        expect(h.calls('whatsapp_record_consent')).toHaveLength(0);
        expect(h.calls('whatsapp_enqueue_outbound')[0]).toMatchObject({
            p_event_type: 'consent_prompt', p_dedupe_key: 'consent_prompt:wamid.abc1', p_payload: { body: PROMPT_TEXT }, p_category: 'service',
        });
        expect(h.calls('whatsapp_bot_mark_prompted')).toEqual([{ p_conversation_id: 'conv-1' }]);
        expect(r).toEqual({ claimed: 1, enqueued: 1 });
    });

    it('ya preguntado hace menos de 30 dias -> nada', async () => {
        const h = harness([claimRow({ conversation_state: { consent_prompt_at: hoursAgo(24 * 29) } })]);
        expect(await run(h)).toEqual({ claimed: 1, enqueued: 0 });
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(0);
    });

    it('prompt de hace mas de 30 dias y sin consentimientos -> vuelve a preguntar', async () => {
        const h = harness([claimRow({ conversation_state: { consent_prompt_at: hoursAgo(24 * 31) } })]);
        expect((await run(h)).enqueued).toBe(1);
    });

    it('cliente con alguna fila de consentimiento -> no se le pregunta', async () => {
        const h = harness([claimRow({ has_consent_rows: true })]);
        await run(h);
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(0);
    });

    it('sin cliente enlazado -> no se pregunta', async () => {
        const h = harness([claimRow({ customer_id: null })]);
        await run(h);
        expect(h.calls('whatsapp_enqueue_outbound')).toHaveLength(0);
    });

    it('si el encolado no ocurre (disabled) no marca prompted', async () => {
        const h = harness([claimRow()], { enqueue: { enqueued: false, id: null, reason: 'disabled' } });
        expect(await run(h)).toEqual({ claimed: 1, enqueued: 0 });
        expect(h.calls('whatsapp_bot_mark_prompted')).toHaveLength(0);
    });
});

describe('handleInbound - kick del sender (best effort)', () => {
    it('se invoca una sola vez cuando hubo al menos un encolado', async () => {
        const h = harness([claimRow({ body: 'BAJA' }), claimRow({ wamid: 'wamid.ABC2', body: 'BAJA', conversation_id: 'conv-2', customer_id: 'cust-2' })]);
        await run(h, ['wamid.ABC1', 'wamid.ABC2']);
        expect(h.kickSender).toHaveBeenCalledTimes(1);
    });

    it('no se invoca si no se encolo nada', async () => {
        const h = harness([claimRow({ has_consent_rows: true })]);
        await run(h);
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
