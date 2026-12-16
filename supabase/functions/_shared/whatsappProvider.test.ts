// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMetaCloudProvider, type SendMessage, type WhatsAppProvider } from './whatsappProvider.ts';
import { parseMetaWebhook } from './whatsappInbound.ts';
import { classifyMetaError } from './whatsappRetry.ts';
import { runProviderContract, type ContractScenario } from './whatsappProviderContract.ts';

const fixture = (n: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/whatsapp/${n}.json`, import.meta.url), 'utf8'));
// Valores de PRUEBA, no son credenciales reales.
const TOKEN = 'TEST_ONLY_TOKEN_abc123';
const API_VERSION = 'v99.0';
const PNID = '100000000000001';
const TEXT: SendMessage = { phoneNumberId: PNID, to: '50370000000', kind: 'text', payload: { body: 'Tu pedido va en camino' } };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type FetchFn = typeof fetch;
const make = (f: FetchFn, timeoutMs = 10_000) => createMetaCloudProvider({ fetch: f, accessToken: TOKEN, apiVersion: API_VERSION, timeoutMs });

afterEach(() => { vi.useRealTimers(); });

describe('createMetaCloudProvider.send - forma del request', () => {
    it('POST a graph.facebook.com/{version}/{pnid}/messages con Bearer y JSON de texto', async () => {
        const f = vi.fn(async () => json(200, fixture('send-ok')));
        const r = await make(f as unknown as FetchFn).send(TEXT);
        expect(r).toEqual({ ok: true, wamid: 'wamid.TEST_SEND_OK_0001' });
        expect(f).toHaveBeenCalledTimes(1);
        const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(`https://graph.facebook.com/${API_VERSION}/${PNID}/messages`);
        expect(init.method).toBe('POST');
        const headers = init.headers as Record<string, string>;
        expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
        expect(headers['Content-Type']).toBe('application/json');
        expect(JSON.parse(init.body as string)).toEqual({
            messaging_product: 'whatsapp', to: '50370000000', type: 'text', text: { body: 'Tu pedido va en camino' },
        });
    });

    it('kind template usa la forma de plantilla', async () => {
        const f = vi.fn(async () => json(200, fixture('send-ok')));
        const tpl = { name: 'order_update', language: { code: 'es' } };
        await make(f as unknown as FetchFn).send({ ...TEXT, kind: 'template', payload: tpl });
        const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
        expect(JSON.parse(init.body as string)).toEqual({
            messaging_product: 'whatsapp', to: '50370000000', type: 'template', template: tpl,
        });
    });
});

describe('createMetaCloudProvider.send - errores', () => {
    it.each([
        ['131047', 400, 'template_required'],
        ['130429', 429, 'retryable'],
        ['100', 400, 'permanent'],
        ['190', 401, 'retryable'],
    ])('fixture send-error-%s (HTTP %i) -> %s', async (code, status, cls) => {
        const f = async () => json(status, fixture(`send-error-${code}`));
        const r = await make(f as unknown as FetchFn).send(TEXT);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toMatchObject({ class: cls, code });
    });

    it('429 trae piso de 60 s', async () => {
        const r = await make((async () => json(429, fixture('send-error-130429'))) as unknown as FetchFn).send(TEXT);
        if (r.ok) throw new Error('esperaba error');
        expect(r.error.minDelayMs).toBe(60000);
    });

    it('timeout (AbortController) -> retryable timeout', async () => {
        vi.useFakeTimers();
        const f = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_res, rej) => {
            init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        }));
        const p = make(f as unknown as FetchFn, 5000).send(TEXT);
        await vi.advanceTimersByTimeAsync(5000);
        const r = await p;
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toMatchObject({ class: 'retryable', code: 'timeout' });
    });

    it('fetch que lanza (red) -> retryable network y no lanza', async () => {
        const r = await make((async () => { throw new Error('ECONNRESET'); }) as unknown as FetchFn).send(TEXT);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toMatchObject({ class: 'retryable', code: 'network' });
    });

    it('200 con cuerpo malformado (sin messages[0].id) -> retryable', async () => {
        const r = await make((async () => json(200, { messaging_product: 'whatsapp', messages: [] })) as unknown as FetchFn).send(TEXT);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.class).toBe('retryable');
    });

    it('200 con cuerpo no JSON -> retryable', async () => {
        const r = await make((async () => new Response('<html>oops</html>', { status: 200 })) as unknown as FetchFn).send(TEXT);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.class).toBe('retryable');
    });

    it('el token jamas aparece en el error devuelto (ni siquiera si Meta o la red lo reflejan)', async () => {
        const reflect = async () => json(401, { error: { code: 190, message: `token ${TOKEN} invalido`, type: 'OAuthException' } });
        const r1 = await make(reflect as unknown as FetchFn).send(TEXT);
        const r2 = await make((async () => { throw new Error(`fetch failed Authorization: Bearer ${TOKEN}`); }) as unknown as FetchFn).send(TEXT);
        for (const r of [r1, r2]) {
            expect(r.ok).toBe(false);
            expect(JSON.stringify(r)).not.toContain(TOKEN);
        }
    });
});

describe('createMetaCloudProvider - config y delegacion', () => {
    it('falla rapido y sin secretos si falta apiVersion o accessToken', () => {
        expect(() => createMetaCloudProvider({ fetch, accessToken: TOKEN, apiVersion: '', timeoutMs: 1000 })).toThrow(/apiVersion/);
        expect(() => createMetaCloudProvider({ fetch, accessToken: '', apiVersion: API_VERSION, timeoutMs: 1000 })).toThrow(/accessToken/);
    });

    it('parseInbound delega en parseMetaWebhook', () => {
        const p = make((async () => json(200, {})) as unknown as FetchFn);
        const body = fixture('multi-entry');
        expect(p.parseInbound(body)).toEqual(parseMetaWebhook(body));
    });

    it('classifyError delega en classifyMetaError', () => {
        const p = make((async () => json(200, {})) as unknown as FetchFn);
        const input = { httpStatus: 400, body: fixture('send-error-131047') };
        expect(p.classifyError(input)).toEqual(classifyMetaError(input));
    });
});

// --- Contrato: Meta (fetch inyectado) y un fake independiente deben pasar la MISMA suite ---
function metaFactory(scenario: ContractScenario): WhatsAppProvider {
    const f: Record<ContractScenario, FetchFn> = {
        'send-ok': (async () => json(200, fixture('send-ok'))) as unknown as FetchFn,
        'send-retryable-failure': (async () => json(503, { error: { code: 2, message: 'Service' } })) as unknown as FetchFn,
        'send-permanent-failure': (async () => json(400, fixture('send-error-100'))) as unknown as FetchFn,
        'send-throws': (async () => { throw new Error('boom'); }) as unknown as FetchFn,
    };
    return make(f[scenario]);
}
runProviderContract('MetaCloud', metaFactory);

function fakeFactory(scenario: ContractScenario): WhatsAppProvider {
    return {
        parseInbound: (j) => parseMetaWebhook(j),
        classifyError: () => ({ class: 'retryable', code: 'fake', message: 'fake' }),
        async send() {
            switch (scenario) {
                case 'send-ok': return { ok: true, wamid: 'wamid.FAKE_1' };
                case 'send-retryable-failure': return { ok: false, error: { class: 'retryable', code: 'fake', message: 'x' } };
                case 'send-permanent-failure': return { ok: false, error: { class: 'permanent', code: 'fake', message: 'x' } };
                default: return { ok: false, error: { class: 'retryable', code: 'fake', message: 'threw' } };
            }
        },
    };
}
runProviderContract('Fake (sustituible)', fakeFactory);
