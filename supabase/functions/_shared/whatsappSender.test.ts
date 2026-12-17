// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { handleWhatsAppSender, type ClaimedOutboxRow, type WhatsAppSenderDeps } from './whatsappSender.ts';
import type { SendMessage, SendResult, WhatsAppProvider } from './whatsappProvider.ts';
import { runProviderContract, type ContractScenario } from './whatsappProviderContract.ts';
import { nextAttemptDelayMs } from './whatsappRetry.ts';
import { parseMetaWebhook } from './whatsappInbound.ts';
import type { LogEntry } from './guestOrder.ts';

const WORKER_SECRET = 'test-worker-secret-dummy';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const PNID = '100000000000001';

function row(over: Partial<ClaimedOutboxRow> = {}): ClaimedOutboxRow {
    return {
        id: 'row-1', tenant_id: 't1', account_id: 'a1', phone_number_id: PNID,
        to_wa_id: '50370000000', to_user_id: null, kind: 'text', payload: { body: 'hola' },
        attempts: 1, max_attempts: 8, lease_token: 'lease-1',
        last_inbound_at: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(),
        event_type: 'order_status', category: 'service', template: null, consent_ok: true,
        ...over,
    };
}

interface Harness {
    deps: WhatsAppSenderDeps;
    rpc: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    provider: WhatsAppProvider;
    logs: LogEntry[];
    env: Record<string, string | undefined>;
    finishCalls: () => Record<string, unknown>[];
}

function harness(rows: ClaimedOutboxRow[], sendImpl?: (m: SendMessage) => Promise<SendResult>): Harness {
    const env: Record<string, string | undefined> = { WHATSAPP_WORKER_SECRET: WORKER_SECRET };
    const logs: LogEntry[] = [];
    const send = vi.fn(sendImpl ?? (async () => ({ ok: true, wamid: 'wamid.OUT_1' }) as SendResult));
    const provider: WhatsAppProvider = {
        parseInbound: () => ({ groups: [] }),
        classifyError: () => ({ class: 'retryable', code: 'x', message: 'x' }),
        send,
    };
    const rpc = vi.fn(async (fn: string) => {
        if (fn === 'whatsapp_outbox_claim') return { data: rows, error: null };
        if (fn === 'whatsapp_outbox_finish') return { data: true, error: null };
        return { data: null, error: { code: 'XX000' } };
    });
    const deps: WhatsAppSenderDeps = {
        env: (k) => env[k], rpc, provider, now: () => NOW, random: () => 0.5, log: (e) => logs.push(e),
    };
    return {
        deps, rpc, send, provider, logs, env,
        finishCalls: () => (rpc.mock.calls as unknown[][]).filter((c) => c[0] === 'whatsapp_outbox_finish').map((c) => c[1] as Record<string, unknown>),
    };
}

const req = (opts: { method?: string; secret?: string | null } = {}) => {
    const headers: Record<string, string> = {};
    const s = opts.secret === undefined ? WORKER_SECRET : opts.secret;
    if (s !== null) headers['x-whatsapp-worker-secret'] = s;
    return new Request('http://localhost/functions/v1/whatsapp-sender', { method: opts.method ?? 'POST', headers });
};

const run = async (h: Harness, r: Request = req()) => {
    const res = await handleWhatsAppSender(r, h.deps);
    return { res, body: (await res.clone().json().catch(() => null)) as Record<string, number> | null };
};

describe('handleWhatsAppSender - autenticacion', () => {
    it.each([
        ['secreto incorrecto', 'otro'],
        ['sin header', null],
        ['vacio', ''],
    ])('%s -> 401 y rpc nunca se llama', async (_n, secret) => {
        const h = harness([row()]);
        const { res } = await run(h, req({ secret }));
        expect(res.status).toBe(401);
        expect(h.rpc).not.toHaveBeenCalled();
        expect(h.send).not.toHaveBeenCalled();
    });

    it('WHATSAPP_WORKER_SECRET sin configurar -> 401 (nunca iguala un header vacio) y log ERROR', async () => {
        const h = harness([row()]);
        h.env.WHATSAPP_WORKER_SECRET = undefined;
        const { res } = await run(h, req({ secret: '' }));
        expect(res.status).toBe(401);
        expect(h.logs.some((l) => l.level === 'ERROR')).toBe(true);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it('el secreto se lee por request', async () => {
        const h = harness([]);
        expect((await run(h)).res.status).toBe(200);
        h.env.WHATSAPP_WORKER_SECRET = 'rotado';
        expect((await run(h)).res.status).toBe(401);
        expect((await run(h, req({ secret: 'rotado' }))).res.status).toBe(200);
    });

    it.each(['GET', 'PUT', 'DELETE'])('%s -> 405', async (method) => {
        const h = harness([]);
        const { res } = await run(h, req({ method }));
        expect(res.status).toBe(405);
        expect(h.rpc).not.toHaveBeenCalled();
    });
});

describe('handleWhatsAppSender - claim', () => {
    it('claim vacio -> 200 con contadores en cero', async () => {
        const h = harness([]);
        const { res, body } = await run(h);
        expect(res.status).toBe(200);
        expect(body).toEqual({ claimed: 0, sent: 0, retried: 0, dead: 0, template_required: 0, cancelled: 0, finish_failed: 0 });
        expect(h.send).not.toHaveBeenCalled();
    });

    it('reclama con (10, 120)', async () => {
        const h = harness([]);
        await run(h);
        expect(h.rpc).toHaveBeenCalledWith('whatsapp_outbox_claim', { p_limit: 10, p_lease_seconds: 120 });
    });

    it('error del claim -> 500 y ningun envio', async () => {
        const h = harness([]);
        h.rpc.mockImplementation(async () => ({ data: null, error: { code: '42501', message: 'permiso con 50370000000' } }));
        const { res } = await run(h);
        expect(res.status).toBe(500);
        expect(h.send).not.toHaveBeenCalled();
        expect(JSON.stringify(h.logs)).not.toContain('50370000000');
    });
});

describe('handleWhatsAppSender - ventana de 24h', () => {
    it('ventana abierta -> provider.send con telefono y finish(sent, wamid) con el lease_token de la fila', async () => {
        const h = harness([row()]);
        const { res, body } = await run(h);
        expect(res.status).toBe(200);
        expect(h.send).toHaveBeenCalledTimes(1);
        expect(h.send).toHaveBeenCalledWith({ phoneNumberId: PNID, to: '50370000000', toUserId: null, kind: 'text', payload: { body: 'hola' } });
        expect(h.finishCalls()).toEqual([{
            p_id: 'row-1', p_lease_token: 'lease-1', p_result: 'sent', p_wamid: 'wamid.OUT_1',
            p_error_code: null, p_error: null, p_next_attempt_at: null,
        }]);
        expect(body).toMatchObject({ claimed: 1, sent: 1 });
    });

    it('ventana cerrada -> finish(template_required) SIN llamar al provider', async () => {
        const old = new Date(NOW.getTime() - 25 * 3600 * 1000).toISOString();
        const h = harness([row({ last_inbound_at: old })]);
        const { body } = await run(h);
        expect(h.send).not.toHaveBeenCalled();
        expect(h.finishCalls()[0]).toMatchObject({ p_id: 'row-1', p_lease_token: 'lease-1', p_result: 'template_required', p_error_code: 'window_closed' });
        expect(body).toMatchObject({ claimed: 1, template_required: 1, sent: 0 });
    });

    it('sin inbound previo -> template_required', async () => {
        const h = harness([row({ last_inbound_at: null })]);
        await run(h);
        expect(h.send).not.toHaveBeenCalled();
        expect(h.finishCalls()[0].p_result).toBe('template_required');
    });

    it('margen: 23h50m exactos -> cerrada', async () => {
        const h = harness([row({ last_inbound_at: new Date(NOW.getTime() - (23 * 60 + 50) * 60 * 1000).toISOString() })]);
        await run(h);
        expect(h.finishCalls()[0].p_result).toBe('template_required');
    });

    it('fila kind=template se envia aunque la ventana este cerrada', async () => {
        const h = harness([row({ kind: 'template', payload: { name: 'x', language: { code: 'es' } }, last_inbound_at: null })]);
        await run(h);
        expect(h.send).toHaveBeenCalledTimes(1);
        expect(h.finishCalls()[0].p_result).toBe('sent');
    });

    it('contacto solo con BSUID: to null y toUserId lleno', async () => {
        const h = harness([row({ to_wa_id: null, to_user_id: 'CO.123' })]);
        await run(h);
        expect(h.send).toHaveBeenCalledWith(expect.objectContaining({ to: null, toUserId: 'CO.123' }));
    });
});

describe('handleWhatsAppSender - clasificacion de errores', () => {
    const fail = (cls: 'retryable' | 'permanent' | 'template_required', extra: { minDelayMs?: number } = {}) =>
        async (): Promise<SendResult> => ({ ok: false, error: { class: cls, code: '999', message: 'boom', ...extra } });

    it('retryable con intentos restantes -> finish(pending) con next_attempt_at = now + backoff', async () => {
        const h = harness([row({ attempts: 3 })], fail('retryable'));
        const { body } = await run(h);
        const expectedMs = nextAttemptDelayMs(3, 0.5, undefined);
        expect(h.finishCalls()[0]).toMatchObject({
            p_result: 'pending', p_error_code: '999', p_error: 'boom',
            p_next_attempt_at: new Date(NOW.getTime() + expectedMs).toISOString(),
        });
        expect(body).toMatchObject({ retried: 1 });
    });

    it('minDelayMs (429) se aplica como piso', async () => {
        const h = harness([row({ attempts: 1 })], fail('retryable', { minDelayMs: 60000 }));
        await run(h);
        const expectedMs = nextAttemptDelayMs(1, 0.5, 60000);
        expect(expectedMs).toBeGreaterThanOrEqual(60000);
        expect(h.finishCalls()[0].p_next_attempt_at).toBe(new Date(NOW.getTime() + expectedMs).toISOString());
    });

    it('retryable con attempts >= max_attempts -> dead', async () => {
        const h = harness([row({ attempts: 8, max_attempts: 8 })], fail('retryable'));
        const { body } = await run(h);
        expect(h.finishCalls()[0]).toMatchObject({ p_result: 'dead', p_next_attempt_at: null });
        expect(body).toMatchObject({ dead: 1, retried: 0 });
    });

    it('permanent -> dead de inmediato', async () => {
        const h = harness([row({ attempts: 1 })], fail('permanent'));
        await run(h);
        expect(h.finishCalls()[0]).toMatchObject({ p_result: 'dead', p_error_code: '999' });
    });

    it('template_required del provider (131047) -> finish(template_required)', async () => {
        const h = harness([row()], fail('template_required'));
        const { body } = await run(h);
        expect(h.finishCalls()[0].p_result).toBe('template_required');
        expect(body).toMatchObject({ template_required: 1 });
    });
});

describe('handleWhatsAppSender - robustez del lote', () => {
    it('una excepcion del provider no aborta el lote: esa fila se reintenta y la siguiente se envia', async () => {
        const rows = [row({ id: 'r1', lease_token: 'l1' }), row({ id: 'r2', lease_token: 'l2' })];
        let n = 0;
        const h = harness(rows, async () => {
            n++;
            if (n === 1) throw new Error('kaboom con token SECRETO');
            return { ok: true, wamid: 'wamid.2' };
        });
        const { res, body } = await run(h);
        expect(res.status).toBe(200);
        const finishes = h.finishCalls();
        expect(finishes).toHaveLength(2);
        expect(finishes[0]).toMatchObject({ p_id: 'r1', p_lease_token: 'l1', p_result: 'pending' });
        expect(finishes[1]).toMatchObject({ p_id: 'r2', p_lease_token: 'l2', p_result: 'sent' });
        expect(body).toMatchObject({ claimed: 2, retried: 1, sent: 1 });
        expect(JSON.stringify(h.logs)).not.toContain('SECRETO');
    });

    it('las filas se procesan en orden y de una en una', async () => {
        const rows = [row({ id: 'r1' }), row({ id: 'r2' }), row({ id: 'r3' })];
        const order: string[] = [];
        let inFlight = 0;
        let maxInFlight = 0;
        const h = harness(rows, async (m) => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            order.push(String((m.payload as { body: string }).body));
            await new Promise((r) => setTimeout(r, 1));
            inFlight--;
            return { ok: true, wamid: 'w' };
        });
        h.deps.rpc = vi.fn(async (fn: string) => (fn === 'whatsapp_outbox_claim'
            ? { data: rows.map((r, i) => ({ ...r, payload: { body: `m${i + 1}` } })), error: null }
            : { data: true, error: null }));
        await run(h);
        expect(order).toEqual(['m1', 'm2', 'm3']);
        expect(maxInFlight).toBe(1);
    });

    it('finish que falla se reintenta una vez; si sigue fallando cuenta finish_failed y el lote sigue', async () => {
        const rows = [row({ id: 'r1' }), row({ id: 'r2' })];
        const h = harness(rows);
        const finishIds: string[] = [];
        h.deps.rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
            if (fn === 'whatsapp_outbox_claim') return { data: rows, error: null };
            finishIds.push(String(args.p_id));
            if (args.p_id === 'r1') return { data: null, error: { code: '57014' } };
            return { data: true, error: null };
        });
        const { body } = await run(h);
        expect(finishIds).toEqual(['r1', 'r1', 'r2']);
        expect(body).toMatchObject({ claimed: 2, finish_failed: 1, sent: 1 });
        expect(h.logs.some((l) => l.level === 'ERROR')).toBe(true);
    });

    it('finish=false (token vencido, no-op) se registra y no cuenta como enviado', async () => {
        const h = harness([row()]);
        h.deps.rpc = vi.fn(async (fn: string) => (fn === 'whatsapp_outbox_claim' ? { data: [row()], error: null } : { data: false, error: null }));
        const { body } = await run(h);
        expect(body).toMatchObject({ claimed: 1, sent: 0 });
        expect(h.logs.some((l) => l.level === 'WARN')).toBe(true);
    });
});

describe('handleWhatsAppSender - provider, secretos y logs', () => {
    it('provider como fabrica: se invoca una vez por request con env, despues de autenticar', async () => {
        const h = harness([row()]);
        const factory = vi.fn((env: (k: string) => string | undefined) => { void env; return h.provider; });
        h.deps.provider = factory;
        await run(h, req({ secret: 'otro' }));
        expect(factory).not.toHaveBeenCalled();
        await run(h);
        await run(h);
        expect(factory).toHaveBeenCalledTimes(2);
        expect(typeof factory.mock.calls[0][0]).toBe('function');
    });

    it('fabrica que lanza (token o version sin configurar) -> 500 sin reclamar filas y sin filtrar el mensaje', async () => {
        const h = harness([row()]);
        h.deps.provider = () => { throw new Error('whatsapp provider: apiVersion is required'); };
        const { res } = await run(h);
        expect(res.status).toBe(500);
        expect(h.rpc).not.toHaveBeenCalled();
        expect(h.logs.some((l) => l.level === 'ERROR')).toBe(true);
    });

    it('logs: telefono enmascarado, sin cuerpo, sin secreto ni lease_token', async () => {
        const h = harness([row()]);
        await run(h);
        const dump = JSON.stringify(h.logs);
        expect(dump).not.toContain('50370000000');
        expect(dump).not.toContain('hola');
        expect(dump).not.toContain(WORKER_SECRET);
        expect(dump).not.toContain('lease-1');
        expect(h.logs.length).toBeGreaterThan(0);
    });

    it('nunca envia nada si la cuenta esta apagada: el claim vacio (solo cuentas enabled) no llama al provider', async () => {
        const h = harness([]);
        await run(h);
        expect(h.send).not.toHaveBeenCalled();
    });
});

describe('handleWhatsAppSender - consentimiento (2a)', () => {
    it('consent_ok=false -> finish cancelled/no_consent, sin llamar al provider, summary.cancelled', async () => {
        const h = harness([row({ consent_ok: false, category: 'marketing' })]);
        const { res, body } = await run(h);
        expect(res.status).toBe(200);
        expect(h.send).not.toHaveBeenCalled();
        expect(h.finishCalls()).toHaveLength(1);
        expect(h.finishCalls()[0]).toMatchObject({ p_id: 'row-1', p_lease_token: 'lease-1', p_result: 'cancelled', p_error_code: 'no_consent', p_wamid: null });
        expect(body).toMatchObject({ claimed: 1, cancelled: 1, sent: 0, dead: 0 });
    });

    it('consent_ok=false tiene prioridad sobre la ventana cerrada y la plantilla', async () => {
        const h = harness([row({ consent_ok: false, last_inbound_at: null, template: { name: 'estado_pedido', language: 'es', param_keys: ['order_number'] } })]);
        await run(h);
        expect(h.send).not.toHaveBeenCalled();
        expect(h.finishCalls()[0]).toMatchObject({ p_result: 'cancelled' });
    });

    it('el log del cancelado no filtra el telefono completo', async () => {
        const h = harness([row({ consent_ok: false })]);
        await run(h);
        expect(JSON.stringify(h.logs)).not.toContain('50370000000');
    });
});

describe('handleWhatsAppSender - matriz de avisos por nivel (2b, D13)', () => {
    const util = (level: string | null | undefined, status: string, over: Partial<ClaimedOutboxRow> = {}) =>
        row({
            category: 'utility', event_type: 'order_status', consent_ok: true,
            payload: { body: 'hola', order_status: status, vars: {} },
            ...(level === undefined ? {} : { consent_level: level }),
            ...over,
        });

    it.each([['minimal', 'Delivered'], ['minimal', 'Approved'], [null, 'Approved'], [null, 'Delivered'], ['unknown', 'Delivered'], ['opted_out', 'Cancelled']])(
        'nivel %s + %s (consent_ok=true del claim): el sender lo cancela sin llamar al proveedor ("Level downgraded before send")',
        async (level, status) => {
            const h = harness([util(level, status)]);
            const { body } = await run(h);
            expect(h.send).not.toHaveBeenCalled();
            expect(h.finishCalls()[0]).toMatchObject({ p_result: 'cancelled', p_error_code: 'no_consent', p_wamid: null });
            expect(body).toMatchObject({ cancelled: 1, sent: 0 });
        },
    );

    it.each([['minimal', 'In Preparation'], ['minimal', 'Cancelled'], [null, 'Cancelled'], ['opted_in', 'Delivered'], ['opted_in', 'Approved']])(
        'nivel %s + %s se envia',
        async (level, status) => {
            const h = harness([util(level, status)]);
            await run(h);
            expect(h.send).toHaveBeenCalledTimes(1);
            expect(h.finishCalls()[0]).toMatchObject({ p_result: 'sent' });
        },
    );

    it('claim sin consent_level (SQL 2a/legado): se confia en consent_ok y se envia', async () => {
        const h = harness([util(undefined, 'Delivered')]);
        await run(h);
        expect(h.send).toHaveBeenCalledTimes(1);
    });

    it('filas de categoria service o marketing no pasan por la matriz utility', async () => {
        const h = harness([util('minimal', 'Delivered', { category: 'service' })]);
        await run(h);
        expect(h.send).toHaveBeenCalledTimes(1);
    });

    it('el motivo del descarte se loguea sin PII ni cuerpo', async () => {
        const h = harness([util('minimal', 'Delivered')]);
        await run(h);
        const dump = JSON.stringify(h.logs);
        expect(dump).toContain('skip_reason');
        expect(dump).not.toContain('50370000000');
        expect(dump).not.toContain('"hola"');
    });
});

describe('handleWhatsAppSender - plantilla fuera de ventana (2a)', () => {
    const tpl = { name: 'estado_pedido', language: 'es', param_keys: ['business_name', 'order_number', 'status_label'] };
    const vars = { business_name: 'Tienda', order_number: 'PED-1', status_label: 'Aprobado' };
    const closed = null;

    it('fuera de ventana + plantilla habilitada + vars completas -> envia kind template con 3 parametros en orden', async () => {
        const h = harness([row({ last_inbound_at: closed, template: tpl, payload: { body: 'hola', vars } })]);
        const { body } = await run(h);
        expect(h.send).toHaveBeenCalledTimes(1);
        const msg = h.send.mock.calls[0][0] as SendMessage;
        expect(msg.kind).toBe('template');
        expect(msg.payload).toEqual({
            name: 'estado_pedido', language: { code: 'es' },
            components: [{ type: 'body', parameters: [{ type: 'text', text: 'Tienda' }, { type: 'text', text: 'PED-1' }, { type: 'text', text: 'Aprobado' }] }],
        });
        expect(body).toMatchObject({ sent: 1, template_required: 0 });
        expect(h.finishCalls()[0]).toMatchObject({ p_result: 'sent' });
    });

    it('fuera de ventana + plantilla pero faltan vars -> template_required/template_params_missing sin provider', async () => {
        const h = harness([row({ last_inbound_at: closed, template: tpl, payload: { body: 'hola', vars: { business_name: 'Tienda' } } })]);
        const { body } = await run(h);
        expect(h.send).not.toHaveBeenCalled();
        expect(h.finishCalls()[0]).toMatchObject({ p_result: 'template_required', p_error_code: 'template_params_missing' });
        expect(body).toMatchObject({ template_required: 1 });
    });

    it('fuera de ventana sin payload.vars -> template_params_missing', async () => {
        const h = harness([row({ last_inbound_at: closed, template: tpl })]);
        await run(h);
        expect(h.finishCalls()[0]).toMatchObject({ p_error_code: 'template_params_missing' });
    });

    it('fuera de ventana sin plantilla -> window_closed sin provider (Etapa 1)', async () => {
        const h = harness([row({ last_inbound_at: closed, template: null })]);
        await run(h);
        expect(h.send).not.toHaveBeenCalled();
        expect(h.finishCalls()[0]).toMatchObject({ p_result: 'template_required', p_error_code: 'window_closed' });
    });

    it('dentro de ventana con plantilla configurada -> texto libre (sin cambios)', async () => {
        const h = harness([row({ template: tpl, payload: { body: 'hola', vars } })]);
        await run(h);
        const msg = h.send.mock.calls[0][0] as SendMessage;
        expect(msg.kind).toBe('text');
        expect(msg.payload).toEqual({ body: 'hola', vars });
    });
});

// Proveedor sustituible: un fake que cumple el contrato funciona sin tocar el sender.
function fakeProvider(scenario: ContractScenario): WhatsAppProvider {
    return {
        parseInbound: parseMetaWebhook,
        classifyError: () => ({ class: 'retryable', code: 'net', message: 'net' }),
        async send() {
            if (scenario === 'send-ok') return { ok: true, wamid: 'wamid.FAKE' };
            if (scenario === 'send-retryable-failure') return { ok: false, error: { class: 'retryable', code: '1', message: 'r' } };
            if (scenario === 'send-permanent-failure') return { ok: false, error: { class: 'permanent', code: '100', message: 'p' } };
            return { ok: false, error: { class: 'retryable', code: 'x', message: 'x' } };
        },
    };
}
runProviderContract('fake (sender)', fakeProvider);

describe('handleWhatsAppSender - proveedor sustituible', () => {
    it('un fake que cumple el contrato se inyecta sin cambios', async () => {
        const h = harness([row()]);
        h.deps.provider = fakeProvider('send-ok');
        const { body } = await run(h);
        expect(body).toMatchObject({ claimed: 1, sent: 1 });
        expect(h.finishCalls()[0]).toMatchObject({ p_result: 'sent', p_wamid: 'wamid.FAKE' });
    });
});
