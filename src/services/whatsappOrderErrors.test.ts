// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifyGuestOrderResult } from './whatsappOrderErrors';

const fail = (code: string, extra: Record<string, unknown> = {}) => ({ ok: false, code, message: 'x', ...extra });

describe('capas: services no depende de ui', () => {
    it('storeService.ts no importa de src/ui/**', () => {
        const src = readFileSync('src/services/storeService.ts', 'utf8');
        expect(src).not.toMatch(/from\s+['"][^'"]*\/ui\//);
    });
    it('whatsappOrderErrors.ts no importa de src/ui/** ni de storeService', () => {
        const src = readFileSync('src/services/whatsappOrderErrors.ts', 'utf8');
        expect(src).not.toMatch(/from\s+['"][^'"]*\/ui\//);
        expect(src).not.toMatch(/from\s+['"]\.\/storeService['"]/);
    });
});

describe('classifyGuestOrderResult (contrato Edge Function E.7)', () => {
    it('200 ok:true con numero => ok con el numero', () => {
        expect(classifyGuestOrderResult(200, { ok: true, order_number: 'PED-1', total: 10 })).toEqual({
            kind: 'ok',
            orderNumber: 'PED-1',
        });
    });

    it('200 ok:true sin numero (honeypot lleno, E-D13) => ok con orderNumber null', () => {
        expect(classifyGuestOrderResult(200, { ok: true, order_number: null })).toEqual({ kind: 'ok', orderNumber: null });
        expect(classifyGuestOrderResult(200, { ok: true })).toEqual({ kind: 'ok', orderNumber: null });
    });

    it.each([
        ['invalid_name', 'store.whatsapp.errors.invalid_name'],
        ['invalid_phone', 'store.whatsapp.errors.invalid_phone'],
        ['invalid_address', 'store.whatsapp.errors.invalid_address'],
        ['invalid_items', 'store.errors.invalid_items'],
        ['too_many_items', 'store.errors.too_many_items'],
        ['invalid_quantity', 'store.errors.invalid_quantity'],
        ['product_unavailable', 'store.errors.product_unavailable'],
        ['too_many_pending', 'store.whatsapp.errors.too_many_pending'],
        ['store_unavailable', 'store.whatsapp.errors.store_unavailable'],
    ])('422/429/503 %s => business %s (no degrada)', (code, key) => {
        const status = code === 'too_many_pending' ? 429 : code === 'store_unavailable' ? 503 : 422;
        expect(classifyGuestOrderResult(status, fail(code))).toEqual({ kind: 'business', i18nKey: key });
    });

    it('insufficient_availability => business con el nombre del producto', () => {
        expect(classifyGuestOrderResult(422, fail('insufficient_availability', { product: 'Manzana' }))).toEqual({
            kind: 'business',
            i18nKey: 'store.errors.insufficient_availability',
            product: 'Manzana',
        });
    });

    it('captcha_failed => business con resetCaptcha', () => {
        expect(classifyGuestOrderResult(403, fail('captcha_failed'))).toEqual({
            kind: 'business',
            i18nKey: 'store.whatsapp.captchaFailed',
            resetCaptcha: true,
        });
    });

    it.each([
        ['guest_rate_limited (E-D12)', 429, fail('guest_rate_limited')],
        ['technical', 500, fail('technical')],
        ['origin_not_allowed', 403, fail('origin_not_allowed')],
        ['5xx sin cuerpo util', 502, { foo: 1 }],
        ['503 con JSON de proxy sin code', 503, { error: 'bad gateway' }],
        ['codigo desconocido', 422, fail('algo_nuevo')],
        ['invalid_request', 400, fail('invalid_request')],
        ['payload_too_large', 413, fail('payload_too_large')],
        ['method_not_allowed', 405, fail('method_not_allowed')],
        ['502 technical', 502, fail('technical')],
        ['respuesta no-JSON', 200, undefined],
        ['body null', 200, null],
        ['200 sin ok', 200, { hello: 'world' }],
    ])('%s => degraded', (_label, status, body) => {
        expect(classifyGuestOrderResult(status, body)).toEqual({ kind: 'degraded' });
    });

    it('red o timeout (status null) => degraded', () => {
        expect(classifyGuestOrderResult(null, undefined)).toEqual({ kind: 'degraded' });
    });

    it('guest_rate_limited gana sobre un 429 generico: no es error de negocio', () => {
        expect(classifyGuestOrderResult(429, fail('guest_rate_limited')).kind).toBe('degraded');
        expect(classifyGuestOrderResult(429, fail('too_many_pending')).kind).toBe('business');
    });
});
