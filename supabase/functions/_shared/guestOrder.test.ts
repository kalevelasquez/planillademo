// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  handleGuestOrder,
  maskPhone,
  mapRpcError,
  type GuestOrderDeps,
  type LogEntry,
} from './guestOrder';

const ORIGIN = 'https://planillademosv.vercel.app';
const SECRET = 'test-secret-do-not-leak';
const TOKEN = 'tok-abc-123';

const validBody = () => ({
  name: 'Maria Lopez',
  phone: '7123-4567',
  address: 'Colonia Escalon, San Salvador',
  notes: 'sin cebolla',
  items: [{ product_key: 'p1', quantity: 2 }],
  turnstile_token: TOKEN,
  company_website: '',
});

const okVerify = () => ({
  success: true,
  hostname: 'planillademosv.vercel.app',
  action: 'guest_order',
});

function makeDeps(over: Partial<GuestOrderDeps> = {}) {
  const logs: LogEntry[] = [];
  const fetchMock = vi.fn(async () =>
    new Response(JSON.stringify(okVerify()), { status: 200 }),
  );
  const rpcMock = vi.fn(async () => ({
    data: [{ order_id: 'uuid-1', order_number: 'WEB-0001', total: 12.5 }],
    error: null,
  }));
  const deps: GuestOrderDeps = {
    fetch: fetchMock as unknown as typeof fetch,
    rpc: rpcMock as unknown as GuestOrderDeps['rpc'],
    env: {
      ALLOWED_ORIGINS: `${ORIGIN},http://localhost:5173`,
      TURNSTILE_SECRET_KEY: SECRET,
      TURNSTILE_ALLOWED_HOSTNAMES: 'planillademosv.vercel.app,localhost',
    },
    randomUUID: () => 'idem-key-1',
    log: (e) => logs.push(e),
    ...over,
  };
  return { deps, logs, fetchMock, rpcMock };
}

function post(body: unknown, headers: Record<string, string> = {}, raw?: string) {
  return new Request('https://x.supabase.co/functions/v1/store-guest-order', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ORIGIN,
      'cf-connecting-ip': '203.0.113.9',
      ...headers,
    },
    body: raw ?? JSON.stringify(body),
  });
}

async function json(res: Response) {
  return res.json() as Promise<Record<string, unknown>>;
}

describe('E2.1 metodo, CORS, tamano, validacion, honeypot', () => {
  it('OPTIONS con origin permitido -> 204 con headers CORS y Vary', async () => {
    const { deps, rpcMock } = makeDeps();
    const res = await handleGuestOrder(
      new Request('https://x/f', { method: 'OPTIONS', headers: { origin: ORIGIN } }),
      deps,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('vary')).toContain('Origin');
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
    expect(res.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('content-type');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('OPTIONS con origin ajeno -> 403 origin_not_allowed sin ACAO', async () => {
    const { deps } = makeDeps();
    const res = await handleGuestOrder(
      new Request('https://x/f', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }),
      deps,
    );
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('GET/PUT -> 405 method_not_allowed', async () => {
    const { deps } = makeDeps();
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const res = await handleGuestOrder(
        new Request('https://x/f', { method, headers: { origin: ORIGIN } }),
        deps,
      );
      expect(res.status).toBe(405);
      expect((await json(res)).code).toBe('method_not_allowed');
    }
  });

  it('POST con origin ajeno -> 403 origin_not_allowed, sin ACAO, sin RPC ni siteverify', async () => {
    const { deps, rpcMock, fetchMock } = makeDeps();
    const res = await handleGuestOrder(post(validBody(), { origin: 'https://evil.example' }), deps);
    expect(res.status).toBe(403);
    const body = await json(res);
    expect(body).toMatchObject({ ok: false, code: 'origin_not_allowed' });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(rpcMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('POST sin Origin -> 403 origin_not_allowed', async () => {
    const { deps } = makeDeps();
    const req = new Request('https://x/f', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validBody()),
    });
    const res = await handleGuestOrder(req, deps);
    expect(res.status).toBe(403);
    expect((await json(res)).code).toBe('origin_not_allowed');
  });

  it('ALLOWED_ORIGINS ausente -> 500 technical (falla cerrado)', async () => {
    const { deps } = makeDeps({ env: { TURNSTILE_SECRET_KEY: SECRET, TURNSTILE_ALLOWED_HOSTNAMES: 'a' } });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(500);
    expect((await json(res)).code).toBe('technical');
  });

  it('respuestas a origin permitido llevan ACAO y Vary: Origin', async () => {
    const { deps } = makeDeps();
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('vary')).toContain('Origin');
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('cuerpo > 16 KB -> 413 payload_too_large', async () => {
    const { deps, rpcMock } = makeDeps();
    const big = { ...validBody(), notes: 'x'.repeat(17 * 1024) };
    const res = await handleGuestOrder(post(big), deps);
    expect(res.status).toBe(413);
    expect((await json(res)).code).toBe('payload_too_large');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('cuerpo > 16 KB declarado por content-length -> 413 sin leerlo', async () => {
    const { deps } = makeDeps();
    const res = await handleGuestOrder(post(validBody(), { 'content-length': String(20 * 1024) }), deps);
    expect(res.status).toBe(413);
  });

  it('JSON invalido -> 400 invalid_request', async () => {
    const { deps } = makeDeps();
    const res = await handleGuestOrder(post(null, {}, '{not json'), deps);
    expect(res.status).toBe(400);
    expect((await json(res)).code).toBe('invalid_request');
  });

  it.each([
    ['body array', []],
    ['name no string', { ...validBody(), name: 123 }],
    ['phone ausente', { ...validBody(), phone: undefined }],
    ['address no string', { ...validBody(), address: {} }],
    ['notes numero', { ...validBody(), notes: 5 }],
    ['items no array', { ...validBody(), items: 'x' }],
    ['items vacio', { ...validBody(), items: [] }],
    ['items 31', { ...validBody(), items: Array.from({ length: 31 }, (_, i) => ({ product_key: `p${i}`, quantity: 1 })) }],
    ['item sin product_key', { ...validBody(), items: [{ quantity: 1 }] }],
    ['item quantity string', { ...validBody(), items: [{ product_key: 'p', quantity: '1' }] }],
    ['item null', { ...validBody(), items: [null] }],
    ['honeypot no string', { ...validBody(), company_website: 7 }],
  ])('tipos invalidos (%s) -> 400 invalid_request sin RPC', async (_n, body) => {
    const { deps, rpcMock } = makeDeps();
    const res = await handleGuestOrder(post(body), deps);
    expect(res.status).toBe(400);
    expect((await json(res)).code).toBe('invalid_request');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('items con exactamente 30 pasa la validacion', async () => {
    const { deps, rpcMock } = makeDeps();
    const items = Array.from({ length: 30 }, (_, i) => ({ product_key: `p${i}`, quantity: 1 }));
    const res = await handleGuestOrder(post({ ...validBody(), items }), deps);
    expect(res.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('honeypot lleno -> 200 {ok:true, order_number:null} SIN RPC ni siteverify', async () => {
    const { deps, rpcMock, fetchMock } = makeDeps();
    const res = await handleGuestOrder(post({ ...validBody(), company_website: 'http://spam.example' }), deps);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, order_number: null });
    expect(rpcMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('honeypot solo espacios cuenta como vacio', async () => {
    const { deps, rpcMock } = makeDeps();
    const res = await handleGuestOrder(post({ ...validBody(), company_website: '   ' }), deps);
    expect(res.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });
});

describe('E2.2 Turnstile', () => {
  it('sin token -> 403 captcha_failed sin siteverify ni RPC', async () => {
    const { deps, rpcMock, fetchMock } = makeDeps();
    for (const tok of [undefined, '', '   ', 42]) {
      const res = await handleGuestOrder(post({ ...validBody(), turnstile_token: tok }), deps);
      expect(res.status).toBe(403);
      expect((await json(res)).code).toBe('captcha_failed');
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('envia form a siteverify con secret, response, remoteip e idempotency_key', async () => {
    const { deps, fetchMock } = makeDeps();
    await handleGuestOrder(post(validBody()), deps);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(init.method).toBe('POST');
    const form = new URLSearchParams(String(init.body));
    expect(form.get('secret')).toBe(SECRET);
    expect(form.get('response')).toBe(TOKEN);
    expect(form.get('remoteip')).toBe('203.0.113.9');
    expect(form.get('idempotency_key')).toBe('idem-key-1');
    expect(init.signal).toBeDefined();
  });

  it('remoteip cae al primer x-forwarded-for si no hay cf-connecting-ip', async () => {
    const { deps, fetchMock } = makeDeps();
    const req = new Request('https://x/f', {
      method: 'POST',
      headers: { origin: ORIGIN, 'x-forwarded-for': '198.51.100.7, 10.0.0.1' },
      body: JSON.stringify(validBody()),
    });
    await handleGuestOrder(req, deps);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(new URLSearchParams(String(init.body)).get('remoteip')).toBe('198.51.100.7');
  });

  it('sin IP no manda remoteip', async () => {
    const { deps, fetchMock } = makeDeps();
    const req = new Request('https://x/f', {
      method: 'POST',
      headers: { origin: ORIGIN },
      body: JSON.stringify(validBody()),
    });
    await handleGuestOrder(req, deps);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(new URLSearchParams(String(init.body)).has('remoteip')).toBe(false);
  });

  it.each([
    ['success false', { success: false, 'error-codes': ['invalid-input-response'] }],
    ['hostname ajeno', { ...okVerify(), hostname: 'evil.example' }],
    ['hostname ausente', { success: true, action: 'guest_order' }],
    ['action distinta', { ...okVerify(), action: 'login' }],
    ['action ausente', { success: true, hostname: 'localhost' }],
  ])('siteverify %s -> 403 captcha_failed sin RPC', async (_n, verify) => {
    const { deps, rpcMock } = makeDeps({
      fetch: (async () => new Response(JSON.stringify(verify), { status: 200 })) as unknown as typeof fetch,
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(403);
    expect((await json(res)).code).toBe('captcha_failed');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('hostname localhost permitido', async () => {
    const { deps, rpcMock } = makeDeps({
      fetch: (async () =>
        new Response(JSON.stringify({ ...okVerify(), hostname: 'localhost' }), { status: 200 })) as unknown as typeof fetch,
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('falta TURNSTILE_SECRET_KEY -> 500 technical sin siteverify ni RPC', async () => {
    const { deps, rpcMock, fetchMock } = makeDeps({
      env: { ALLOWED_ORIGINS: ORIGIN, TURNSTILE_ALLOWED_HOSTNAMES: 'localhost' },
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(500);
    expect((await json(res)).code).toBe('technical');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('falta TURNSTILE_ALLOWED_HOSTNAMES -> 500 technical', async () => {
    const { deps, rpcMock } = makeDeps({
      env: { ALLOWED_ORIGINS: ORIGIN, TURNSTILE_SECRET_KEY: SECRET },
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(500);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('siteverify lanza (red) -> 502 technical sin RPC', async () => {
    const { deps, rpcMock } = makeDeps({
      fetch: (async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch,
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(502);
    expect((await json(res)).code).toBe('technical');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('siteverify HTTP 500 o JSON roto -> 502 technical', async () => {
    for (const r of [new Response('boom', { status: 500 }), new Response('<html>', { status: 200 })]) {
      const { deps, rpcMock } = makeDeps({ fetch: (async () => r) as unknown as typeof fetch });
      const res = await handleGuestOrder(post(validBody()), deps);
      expect(res.status).toBe(502);
      expect(rpcMock).not.toHaveBeenCalled();
    }
  });

  it('timeout de 5 s aborta siteverify -> 502 technical', async () => {
    vi.useFakeTimers();
    try {
      const { deps, rpcMock } = makeDeps({
        fetch: ((_u: string, init: RequestInit) =>
          new Promise((_res, rej) => {
            init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
          })) as unknown as typeof fetch,
      });
      const p = handleGuestOrder(post(validBody()), deps);
      await vi.advanceTimersByTimeAsync(4999);
      let settled = false;
      void p.then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      const res = await p;
      expect(res.status).toBe(502);
      expect((await json(res)).code).toBe('technical');
      expect(rpcMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('E2.3 mapeo de errores, exito y logs', () => {
  it('exito -> 200 {ok:true, order_number, total} sin order_id; RPC con args esperados', async () => {
    const { deps, rpcMock } = makeDeps();
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, order_number: 'WEB-0001', total: 12.5 });
    expect(rpcMock).toHaveBeenCalledWith('store_create_guest_order', {
      p_name: 'Maria Lopez',
      p_phone: '7123-4567',
      p_address: 'Colonia Escalon, San Salvador',
      p_items: [{ product_key: 'p1', quantity: 2 }],
      p_notes: 'sin cebolla',
    });
  });

  it('notes ausente -> p_notes null; el payload no puede colar campos extra al RPC (tenant)', async () => {
    const { deps, rpcMock } = makeDeps();
    const body = {
      ...validBody(),
      notes: undefined,
      tenant_id: 'evil',
      items: [{ product_key: 'p1', quantity: 1, price: 0, tenant_id: 'evil' }],
    };
    await handleGuestOrder(post(body), deps);
    const args = (rpcMock.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
    expect(args.p_notes).toBeNull();
    expect(args.p_items).toEqual([{ product_key: 'p1', quantity: 1 }]);
    expect(Object.keys(args).sort()).toEqual(['p_address', 'p_items', 'p_name', 'p_notes', 'p_phone']);
  });

  it('RPC que devuelve objeto en vez de array tambien funciona', async () => {
    const { deps } = makeDeps({
      rpc: (async () => ({ data: { order_id: 'u', order_number: 'WEB-9', total: 1 }, error: null })) as unknown as GuestOrderDeps['rpc'],
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect((await json(res)).order_number).toBe('WEB-9');
  });

  it('RPC sin filas -> 500 technical', async () => {
    const { deps } = makeDeps({
      rpc: (async () => ({ data: [], error: null })) as unknown as GuestOrderDeps['rpc'],
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(500);
    expect((await json(res)).code).toBe('technical');
  });

  const cases: Array<[string, number, string]> = [
    ['SG001', 422, 'invalid_name'],
    ['SG002', 422, 'invalid_phone'],
    ['SG003', 422, 'invalid_address'],
    ['SW005', 422, 'invalid_items'],
    ['SW004', 422, 'too_many_items'],
    ['SW003', 422, 'invalid_quantity'],
    ['SW002', 422, 'product_unavailable'],
    ['SG004', 429, 'too_many_pending'],
    ['SG005', 429, 'guest_rate_limited'],
    ['SW008', 503, 'store_unavailable'],
    ['42501', 500, 'technical'],
    ['SW009', 500, 'technical'],
    ['XX000', 500, 'technical'],
  ];
  it.each(cases)('mapRpcError(%s) -> %i %s', (sqlstate, status, code) => {
    const m = mapRpcError({ code: sqlstate, message: 'm', details: null });
    expect(m.status).toBe(status);
    expect(m.code).toBe(code);
  });

  it('mapRpcError sin code o null -> 500 technical', () => {
    expect(mapRpcError({ message: 'fetch failed' })).toMatchObject({ status: 500, code: 'technical' });
    expect(mapRpcError(null)).toMatchObject({ status: 500, code: 'technical' });
  });

  it('SW001 -> 422 insufficient_availability con product = details (solo nombre)', async () => {
    const { deps } = makeDeps({
      rpc: (async () => ({
        data: null,
        error: { code: 'SW001', message: 'insufficient_availability', details: 'Pan Frances', hint: null },
      })) as unknown as GuestOrderDeps['rpc'],
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(422);
    expect(await json(res)).toMatchObject({
      ok: false,
      code: 'insufficient_availability',
      product: 'Pan Frances',
    });
  });

  it('SW001 sin details -> product ausente (no inventa)', () => {
    const m = mapRpcError({ code: 'SW001', message: 'x' });
    expect(m.code).toBe('insufficient_availability');
    expect(m.product).toBeUndefined();
  });

  it('errores RPC llegan como JSON estable {ok:false, code, message}', async () => {
    const { deps } = makeDeps({
      rpc: (async () => ({ data: null, error: { code: 'SG004', message: 'too_many_pending' } })) as unknown as GuestOrderDeps['rpc'],
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(429);
    const b = await json(res);
    expect(b.ok).toBe(false);
    expect(b.code).toBe('too_many_pending');
    expect(typeof b.message).toBe('string');
  });

  it('el RPC lanza excepcion -> 500 technical', async () => {
    const { deps } = makeDeps({
      rpc: (async () => {
        throw new Error('socket hang up');
      }) as unknown as GuestOrderDeps['rpc'],
    });
    const res = await handleGuestOrder(post(validBody()), deps);
    expect(res.status).toBe(500);
    expect((await json(res)).code).toBe('technical');
  });

  it('maskPhone deja solo los ultimos 4 digitos', () => {
    expect(maskPhone('7123-4567')).toBe('***4567');
    expect(maskPhone('+503 7123 4567')).toBe('***4567');
    expect(maskPhone('12')).toBe('***');
    expect(maskPhone(undefined)).toBe('***');
  });

  it('logs sin telefono completo, sin token, sin secreto, sin direccion ni nombre', async () => {
    const scenarios: Array<Partial<GuestOrderDeps>> = [
      {},
      { rpc: (async () => ({ data: null, error: { code: 'SG001', message: 'invalid_name' } })) as unknown as GuestOrderDeps['rpc'] },
      { rpc: (async () => ({ data: null, error: { code: '42501', message: 'perm Maria Lopez 7123-4567' } })) as unknown as GuestOrderDeps['rpc'] },
      { fetch: (async () => new Response(JSON.stringify({ success: false }), { status: 200 })) as unknown as typeof fetch },
      { fetch: (async () => { throw new Error(`boom ${SECRET} ${TOKEN}`); }) as unknown as typeof fetch },
    ];
    for (const s of scenarios) {
      const { deps, logs } = makeDeps(s);
      await handleGuestOrder(post(validBody()), deps);
      expect(logs.length).toBeGreaterThan(0);
      const dump = JSON.stringify(logs);
      expect(dump).not.toContain(SECRET);
      expect(dump).not.toContain(TOKEN);
      expect(dump).not.toContain('7123-4567');
      expect(dump).not.toContain('71234567');
      expect(dump).not.toContain('Maria Lopez');
      expect(dump).not.toContain('Escalon');
      expect(dump).not.toContain('sin cebolla');
    }
  });

  it('el log de exito incluye ultimos 4 del telefono', async () => {
    const { deps, logs } = makeDeps();
    await handleGuestOrder(post(validBody()), deps);
    expect(JSON.stringify(logs)).toContain('***4567');
  });
});

describe('E2.4 humo: capa pura sin Deno y cableado minimo', () => {
  const read = async (rel: string) => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    return readFileSync(resolve(__dirname, rel), 'utf8');
  };

  it('guestOrder.ts no usa globals de Deno ni imports remotos', async () => {
    const src = await read('./guestOrder.ts');
    expect(src).not.toMatch(/\bDeno\b/);
    expect(src).not.toMatch(/from\s+['"](https?:|npm:|jsr:)/);
  });

  it('index.ts solo escribe via rpc store_create_guest_order (nunca orders/order_items directo)', async () => {
    const src = await read('../store-guest-order/index.ts');
    expect(src).not.toMatch(/\.from\(/);
    expect(src).not.toMatch(/\.insert\(|\.upsert\(|\.update\(|\.delete\(/);
    expect(src).toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(src).toContain('../_shared/guestOrder.ts');
  });

  it('config.toml: verify_jwt=false para store-guest-order', async () => {
    const toml = await read('../../config.toml');
    const block = toml.split('[functions.store-guest-order]')[1]?.split(/\n\[/)[0] ?? '';
    expect(block).toMatch(/verify_jwt\s*=\s*false/);
    expect(block).toMatch(/enabled\s*=\s*true/);
    expect(block).toContain('./functions/store-guest-order/index.ts');
    expect(block).toContain('./functions/store-guest-order/deno.json');
  });
});
