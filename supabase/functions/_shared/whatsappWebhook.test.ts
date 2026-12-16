// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { handleWhatsAppWebhook, type WhatsAppWebhookDeps } from './whatsappWebhook.ts';
import { signMetaBody } from './whatsappSignature.ts';
import type { LogEntry } from './guestOrder.ts';

const DIR = new URL('./__fixtures__/whatsapp/', import.meta.url);
const fixtureText = (n: string) => readFileSync(new URL(`${n}.json`, DIR), 'utf8');

const APP_SECRET = 'test-app-secret-dummy';
const VERIFY_TOKEN = 'test-verify-token-dummy';
const URL_BASE = 'http://localhost/functions/v1/whatsapp-webhook';
const PNID = '100000000000001';

interface Harness {
    deps: WhatsAppWebhookDeps;
    rpc: ReturnType<typeof vi.fn>;
    logs: LogEntry[];
    env: Record<string, string | undefined>;
}

function harness(rpcResult: unknown = { data: { found: true, enabled: false }, error: null }): Harness {
    const env: Record<string, string | undefined> = {
        WHATSAPP_APP_SECRET: APP_SECRET,
        WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN,
    };
    const logs: LogEntry[] = [];
    const rpc = vi.fn(async () => rpcResult as { data: unknown; error: null });
    const deps: WhatsAppWebhookDeps = {
        env: (k) => env[k],
        rpc,
        now: () => new Date('2026-12-15T12:00:00.000Z'),
        log: (e) => logs.push(e),
    };
    return { deps, rpc, logs, env };
}

async function post(body: string | Uint8Array, opts: { secret?: string; header?: string | null; headers?: Record<string, string> } = {}) {
    const raw = typeof body === 'string' ? new TextEncoder().encode(body) : body;
    const headers: Record<string, string> = { 'content-type': 'application/json', ...(opts.headers ?? {}) };
    const sig = opts.header !== undefined ? opts.header : await signMetaBody(raw, opts.secret ?? APP_SECRET);
    if (sig !== null) headers['x-hub-signature-256'] = sig;
    return new Request(URL_BASE, { method: 'POST', headers, body: raw });
}

const get = (qs: string) => new Request(`${URL_BASE}?${qs}`, { method: 'GET' });

describe('handleWhatsAppWebhook - GET handshake', () => {
    it('token correcto -> 200 con el challenge exacto', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(get(`hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1158201444`), h.deps);
        expect(res.status).toBe(200);
        expect(await res.text()).toBe('1158201444');
    });

    it('otro challenge -> se devuelve ese mismo (no hardcodeado)', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(get(`hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=abc987`), h.deps);
        expect(await res.text()).toBe('abc987');
    });

    it('token incorrecto -> 403 sin challenge', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(get('hub.mode=subscribe&hub.verify_token=otro&hub.challenge=999'), h.deps);
        expect(res.status).toBe(403);
        expect(await res.text()).not.toContain('999');
    });

    it('sin token -> 403', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(get('hub.mode=subscribe&hub.challenge=999'), h.deps);
        expect(res.status).toBe(403);
    });

    it('hub.mode distinto de subscribe -> 403', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(get(`hub.mode=unsubscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=999`), h.deps);
        expect(res.status).toBe(403);
    });

    it('VERIFY_TOKEN sin configurar en el entorno -> 403 (nunca valida contra vacio)', async () => {
        const h = harness();
        h.env.WHATSAPP_VERIFY_TOKEN = undefined;
        const res = await handleWhatsAppWebhook(get('hub.mode=subscribe&hub.verify_token=&hub.challenge=999'), h.deps);
        expect(res.status).toBe(403);
    });
});

describe('handleWhatsAppWebhook - metodo y tamano', () => {
    it.each(['PUT', 'DELETE', 'PATCH'])('%s -> 405', async (method) => {
        const h = harness();
        const res = await handleWhatsAppWebhook(new Request(URL_BASE, { method }), h.deps);
        expect(res.status).toBe(405);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it('content-length > 2 MB -> 413 sin leer ni llamar al rpc', async () => {
        const h = harness();
        const req = await post('{}', { headers: { 'content-length': String(2 * 1024 * 1024 + 1) } });
        const res = await handleWhatsAppWebhook(req, h.deps);
        expect(res.status).toBe(413);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it('bytes reales > 2 MB (sin content-length veraz) -> 413', async () => {
        const h = harness();
        const big = new Uint8Array(2 * 1024 * 1024 + 1).fill(97);
        const res = await handleWhatsAppWebhook(await post(big), h.deps);
        expect(res.status).toBe(413);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it('justo 2 MB exactos no es 413', async () => {
        const h = harness();
        const exact = new Uint8Array(2 * 1024 * 1024).fill(97);
        const res = await handleWhatsAppWebhook(await post(exact), h.deps);
        expect(res.status).toBe(400); // firma valida, pero no es JSON
    });
});

describe('handleWhatsAppWebhook - firma antes de parsear', () => {
    it('sin header de firma -> 401, rpc y JSON.parse nunca llamados', async () => {
        const h = harness();
        const parse = vi.spyOn(JSON, 'parse');
        const res = await handleWhatsAppWebhook(await post(fixtureText('inbound-text'), { header: null }), h.deps);
        expect(res.status).toBe(401);
        expect(h.rpc).not.toHaveBeenCalled();
        expect(parse).not.toHaveBeenCalled();
        parse.mockRestore();
    });

    it('firma con otro secreto -> 401', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(await post(fixtureText('inbound-text'), { secret: 'otro-secreto' }), h.deps);
        expect(res.status).toBe(401);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it('un byte alterado tras firmar -> 401', async () => {
        const h = harness();
        const raw = new TextEncoder().encode(fixtureText('inbound-text'));
        const sig = await signMetaBody(raw, APP_SECRET);
        const tampered = raw.slice();
        tampered[10] ^= 1;
        const res = await handleWhatsAppWebhook(await post(tampered, { header: sig }), h.deps);
        expect(res.status).toBe(401);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it('APP_SECRET sin configurar -> 401 y log de error de configuracion', async () => {
        const h = harness();
        h.env.WHATSAPP_APP_SECRET = undefined;
        const res = await handleWhatsAppWebhook(await post(fixtureText('inbound-text')), h.deps);
        expect(res.status).toBe(401);
        expect(h.logs.some((l) => l.level === 'ERROR')).toBe(true);
    });

    it('firma valida + JSON invalido -> 400', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(await post('{not json'), h.deps);
        expect(res.status).toBe(400);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it('el secreto se lee por request: cambiar env cambia la validacion', async () => {
        const h = harness();
        const body = fixtureText('inbound-text');
        expect((await handleWhatsAppWebhook(await post(body), h.deps)).status).toBe(200);
        h.env.WHATSAPP_APP_SECRET = 'rotado';
        expect((await handleWhatsAppWebhook(await post(body), h.deps)).status).toBe(401);
        expect((await handleWhatsAppWebhook(await post(body, { secret: 'rotado' }), h.deps)).status).toBe(200);
    });
});

describe('handleWhatsAppWebhook - ingest', () => {
    it('mensaje de texto: 200 y un whatsapp_ingest con la forma exacta de la RPC', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(await post(fixtureText('inbound-text')), h.deps);
        expect(res.status).toBe(200);
        expect(h.rpc).toHaveBeenCalledTimes(1);
        const [fn, args] = h.rpc.mock.calls[0] as unknown as [string, { p_phone_number_id: string; p_events: Record<string, unknown[]> }];
        expect(fn).toBe('whatsapp_ingest');
        expect(Object.keys(args).sort()).toEqual(['p_events', 'p_phone_number_id']);
        expect(args.p_phone_number_id).toBe(PNID);
        expect(Object.keys(args.p_events).sort()).toEqual(['echoes', 'messages', 'statuses']);
        expect(args.p_events.messages).toHaveLength(1);
        expect(args.p_events.messages[0]).toMatchObject({
            wamid: 'wamid.TEST_INBOUND_TEXT_0001',
            wa_id: '50370000000',
            user_id: 'US.TEST000000000000001',
            kind: 'text',
            body: 'Hola, quiero hacer un pedido',
        });
        expect(args.p_events.echoes).toEqual([]);
        expect(args.p_events.statuses).toEqual([]);
    });

    it('evento solo con BSUID (sin from) llega al rpc con wa_id null', async () => {
        const h = harness();
        const json = JSON.parse(fixtureText('inbound-text'));
        delete json.entry[0].changes[0].value.messages[0].from;
        const res = await handleWhatsAppWebhook(await post(JSON.stringify(json)), h.deps);
        expect(res.status).toBe(200);
        const args = h.rpc.mock.calls[0][1] as { p_events: { messages: Array<Record<string, unknown>> } };
        expect(args.p_events.messages[0]).toMatchObject({ wa_id: null, user_id: 'US.TEST000000000000001' });
    });

    it('multi-entry: una llamada por phone_number_id, estados colapsados', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(await post(fixtureText('multi-entry')), h.deps);
        expect(res.status).toBe(200);
        const pnids = h.rpc.mock.calls.map((c) => (c[1] as { p_phone_number_id: string }).p_phone_number_id);
        expect(pnids.length).toBeGreaterThanOrEqual(2);
        expect(new Set(pnids).size).toBe(pnids.length);
        for (const c of h.rpc.mock.calls) {
            const statuses = (c[1] as { p_events: { statuses: Array<{ wamid: string }> } }).p_events.statuses;
            const wamids = statuses.map((s) => s.wamid);
            expect(new Set(wamids).size).toBe(wamids.length);
        }
    });

    it('estados failed/read del mismo wamid: se envia solo el de mayor rango (failed)', async () => {
        const h = harness();
        const base = JSON.parse(fixtureText('status-sent'));
        const mk = (status: string, extra: Record<string, unknown> = {}) => ({ ...base.entry[0].changes[0].value.statuses[0], status, ...extra });
        base.entry[0].changes[0].value.statuses = [mk('read'), mk('failed', { errors: [{ code: 131026 }] }), mk('delivered')];
        const res = await handleWhatsAppWebhook(await post(JSON.stringify(base)), h.deps);
        expect(res.status).toBe(200);
        const sent = (h.rpc.mock.calls[0][1] as { p_events: { statuses: Array<{ status: string; error_code: string | null }> } }).p_events.statuses;
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ status: 'failed', error_code: '131026' });
    });

    it('eco (coexistencia) va en echoes y no en messages', async () => {
        const h = harness();
        await handleWhatsAppWebhook(await post(fixtureText('smb-message-echo')), h.deps);
        const ev = (h.rpc.mock.calls[0][1] as { p_events: { messages: unknown[]; echoes: unknown[] } }).p_events;
        expect(ev.echoes).toHaveLength(1);
        expect(ev.messages).toEqual([]);
    });

    it('tipo no soportado: 200 y se persiste como unsupported', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(await post(fixtureText('inbound-unsupported')), h.deps);
        expect(res.status).toBe(200);
        const msgs = (h.rpc.mock.calls[0][1] as { p_events: { messages: Array<{ kind: string }> } }).p_events.messages;
        expect(msgs.length).toBeGreaterThan(0);
        expect(msgs.every((m) => m.kind === 'unsupported' || m.kind === 'text')).toBe(true);
    });

    it('cuenta desconocida (found:false) -> 200 y una linea de log enmascarada', async () => {
        const h = harness({ data: { found: false, enabled: false, tenant_id: null }, error: null });
        const res = await handleWhatsAppWebhook(await post(fixtureText('inbound-text')), h.deps);
        expect(res.status).toBe(200);
        const unknown = h.logs.filter((l) => l.message.includes('cuenta desconocida'));
        expect(unknown).toHaveLength(1);
        expect(unknown[0].context.phone_number_id).toBe(PNID);
    });

    it('cuenta deshabilitada: 200, solo se llama whatsapp_ingest (nunca encola)', async () => {
        const h = harness({ data: { found: true, enabled: false }, error: null });
        const res = await handleWhatsAppWebhook(await post(fixtureText('inbound-text')), h.deps);
        expect(res.status).toBe(200);
        expect(h.rpc.mock.calls.map((c) => c[0])).toEqual(['whatsapp_ingest']);
    });

    it('POST duplicado: ambos 200 y el handler no hace caso especial (RPC idempotente)', async () => {
        const h = harness({ data: { found: true, enabled: true, inserted: 0, duplicates: 1 }, error: null });
        const body = fixtureText('inbound-text');
        expect((await handleWhatsAppWebhook(await post(body), h.deps)).status).toBe(200);
        expect((await handleWhatsAppWebhook(await post(body), h.deps)).status).toBe(200);
        expect(h.rpc).toHaveBeenCalledTimes(2);
    });

    it('payload sin eventos utiles (objeto vacio): 200 y sin rpc', async () => {
        const h = harness();
        const res = await handleWhatsAppWebhook(await post('{"object":"whatsapp_business_account","entry":[]}'), h.deps);
        expect(res.status).toBe(200);
        expect(h.rpc).not.toHaveBeenCalled();
    });

    it('rpc con error -> 500 (Meta reintenta; dedupe lo hace seguro)', async () => {
        const h = harness({ data: null, error: { code: '40P01', message: 'deadlock detected' } });
        const res = await handleWhatsAppWebhook(await post(fixtureText('inbound-text')), h.deps);
        expect(res.status).toBe(500);
    });

    it('rpc que lanza -> 500', async () => {
        const h = harness();
        h.rpc.mockRejectedValueOnce(new Error('network down'));
        const res = await handleWhatsAppWebhook(await post(fixtureText('inbound-text')), h.deps);
        expect(res.status).toBe(500);
    });

    it('error en un pnid no impide procesar el otro, pero la respuesta es 500', async () => {
        const h = harness();
        h.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'boom' } });
        const res = await handleWhatsAppWebhook(await post(fixtureText('multi-entry')), h.deps);
        expect(res.status).toBe(500);
        expect(h.rpc.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
});

describe('handleWhatsAppWebhook - logs y secretos', () => {
    it('ningun log contiene telefono completo, secretos, firma ni cuerpo del mensaje', async () => {
        const h = harness({ data: { found: false }, error: null });
        const raw = new TextEncoder().encode(fixtureText('inbound-text'));
        const sig = await signMetaBody(raw, APP_SECRET);
        await handleWhatsAppWebhook(await post(raw, { header: sig }), h.deps);
        await handleWhatsAppWebhook(await post(raw, { header: 'sha256=' + 'a'.repeat(64) }), h.deps);
        await handleWhatsAppWebhook(get('hub.mode=subscribe&hub.verify_token=mal&hub.challenge=1'), h.deps);
        const failing = harness({ data: null, error: { code: 'X', message: 'fallo 50370000000' } });
        await handleWhatsAppWebhook(await post(raw, { header: sig }), failing.deps);
        const all = JSON.stringify([...h.logs, ...failing.logs]);
        expect(h.logs.length).toBeGreaterThan(0);
        expect(all).not.toContain('50370000000');
        expect(all).not.toContain(APP_SECRET);
        expect(all).not.toContain(VERIFY_TOKEN);
        expect(all).not.toContain(sig);
        expect(all).not.toContain('Hola, quiero hacer un pedido');
    });

    it('el telefono aparece solo enmascarado en el log de cuenta desconocida', async () => {
        const h = harness({ data: { found: false }, error: null });
        await handleWhatsAppWebhook(await post(fixtureText('inbound-text')), h.deps);
        expect(JSON.stringify(h.logs)).not.toMatch(/5037\d{7}/);
    });
});

describe('handleWhatsAppWebhook - hook onInbound (2a)', () => {
    const TENANT = '00000000-0000-0000-0000-0000000000a1';
    const found = { data: { found: true, enabled: true, tenant_id: TENANT }, error: null };
    const msg = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ from: '50370000000', id, timestamp: '1766000000', type, ...extra });
    const payload = (messages: unknown[]) => JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: PNID }, messages } }] }],
    });
    const twoTexts = payload([
        msg('wamid.A', 'text', { text: { body: 'BAJA' } }),
        msg('wamid.IMG', 'image', { image: { id: 'x' } }),
        msg('wamid.B', 'text', { text: { body: 'hola' } }),
    ]);

    it('ingesta enabled+found -> onInbound con tenantId y solo los wamids de texto', async () => {
        const h = harness(found);
        const onInbound = vi.fn(async () => {});
        const res = await handleWhatsAppWebhook(await post(twoTexts), { ...h.deps, onInbound });
        expect(res.status).toBe(200);
        expect(onInbound).toHaveBeenCalledTimes(1);
        expect(onInbound).toHaveBeenCalledWith({ tenantId: TENANT, wamids: ['wamid.A', 'wamid.B'] });
    });

    it('cuenta deshabilitada -> onInbound no se llama', async () => {
        const h = harness({ data: { found: true, enabled: false, tenant_id: TENANT }, error: null });
        const onInbound = vi.fn(async () => {});
        await handleWhatsAppWebhook(await post(twoTexts), { ...h.deps, onInbound });
        expect(onInbound).not.toHaveBeenCalled();
    });

    it('cuenta desconocida -> onInbound no se llama', async () => {
        const h = harness({ data: { found: false }, error: null });
        const onInbound = vi.fn(async () => {});
        await handleWhatsAppWebhook(await post(twoTexts), { ...h.deps, onInbound });
        expect(onInbound).not.toHaveBeenCalled();
    });

    it('ingest con error -> onInbound no se llama (y sigue el 500)', async () => {
        const h = harness({ data: null, error: { code: 'XX000' } });
        const onInbound = vi.fn(async () => {});
        const res = await handleWhatsAppWebhook(await post(twoTexts), { ...h.deps, onInbound });
        expect(res.status).toBe(500);
        expect(onInbound).not.toHaveBeenCalled();
    });

    it('sin mensajes de texto -> onInbound no se llama', async () => {
        const h = harness(found);
        const onInbound = vi.fn(async () => {});
        await handleWhatsAppWebhook(await post(payload([msg('wamid.IMG', 'image', { image: { id: 'x' } })])), { ...h.deps, onInbound });
        expect(onInbound).not.toHaveBeenCalled();
    });

    it('onInbound que rechaza -> 200 y WARN sin telefono ni cuerpo', async () => {
        const h = harness(found);
        const onInbound = vi.fn(async () => { throw new Error('boom 50370000000 BAJA'); });
        const res = await handleWhatsAppWebhook(await post(twoTexts), { ...h.deps, onInbound });
        expect(res.status).toBe(200);
        const warn = h.logs.filter((l) => l.level === 'WARN');
        expect(warn.length).toBeGreaterThan(0);
        const dump = JSON.stringify(h.logs);
        expect(dump).not.toContain('50370000000');
        expect(dump).not.toContain('BAJA');
    });

    it('onInbound que lanza de forma sincrona -> 200', async () => {
        const h = harness(found);
        const onInbound = vi.fn(() => { throw new Error('sync'); });
        const res = await handleWhatsAppWebhook(await post(twoTexts), { ...h.deps, onInbound: onInbound as never });
        expect(res.status).toBe(200);
    });

    it('defer recibe la promesa del hook y el handler no la espera', async () => {
        const h = harness(found);
        let release: () => void = () => {};
        const gate = new Promise<void>((r) => { release = r; });
        const onInbound = vi.fn(() => gate);
        const deferred: Promise<unknown>[] = [];
        const defer = vi.fn((p: Promise<unknown>) => { deferred.push(p); });
        const res = await handleWhatsAppWebhook(await post(twoTexts), { ...h.deps, onInbound, defer });
        expect(res.status).toBe(200);
        expect(defer).toHaveBeenCalledTimes(1);
        expect(deferred).toHaveLength(1);
        release();
        await expect(deferred[0]).resolves.toBeUndefined();
    });

    it('defer: el rechazo del hook queda capturado (no hay promesa rechazada)', async () => {
        const h = harness(found);
        const onInbound = vi.fn(async () => { throw new Error('x'); });
        const deferred: Promise<unknown>[] = [];
        await handleWhatsAppWebhook(await post(twoTexts), { ...h.deps, onInbound, defer: (p) => { deferred.push(p); } });
        await expect(deferred[0]).resolves.toBeUndefined();
        expect(h.logs.some((l) => l.level === 'WARN')).toBe(true);
    });

    it('sin onInbound el comportamiento es el de la Etapa 1', async () => {
        const h = harness(found);
        const res = await handleWhatsAppWebhook(await post(twoTexts), h.deps);
        expect(res.status).toBe(200);
        expect(h.rpc).toHaveBeenCalledTimes(1);
    });
});
