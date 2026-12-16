// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifyMetaError, nextAttemptDelayMs } from './whatsappRetry.ts';

const fixture = (n: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/whatsapp/${n}.json`, import.meta.url), 'utf8'));
const errBody = (code: number, message = 'msg') => ({ error: { message, type: 'OAuthException', code } });

describe('classifyMetaError (D6)', () => {
    it('errores de red / abort / timeout -> retryable', () => {
        const r = classifyMetaError({ httpStatus: null, body: null, networkError: new Error('ECONNRESET') });
        expect(r.class).toBe('retryable');
        expect(r.code).toBe('network');
        const a = classifyMetaError({ httpStatus: null, body: null, networkError: Object.assign(new Error('x'), { name: 'AbortError' }) });
        expect(a).toMatchObject({ class: 'retryable', code: 'timeout' });
    });

    it.each([500, 502, 503, 504])('HTTP %i -> retryable', (s) => {
        expect(classifyMetaError({ httpStatus: s, body: null }).class).toBe('retryable');
    });

    it.each([1, 2, 131000, 131016, 133004])('codigo %i -> retryable sin piso', (c) => {
        const r = classifyMetaError({ httpStatus: 400, body: errBody(c) });
        expect(r.class).toBe('retryable');
        expect(r.minDelayMs).toBeUndefined();
        expect(r.code).toBe(String(c));
    });

    it('HTTP 429 -> retryable con piso 60s', () => {
        expect(classifyMetaError({ httpStatus: 429, body: null })).toMatchObject({ class: 'retryable', minDelayMs: 60000 });
    });

    it.each([4, 80007, 130429, 131056])('codigo %i -> retryable con piso 60s', (c) => {
        expect(classifyMetaError({ httpStatus: 400, body: errBody(c) })).toMatchObject({ class: 'retryable', minDelayMs: 60000 });
    });

    it('fixture send-error-130429 -> piso 60s', () => {
        expect(classifyMetaError({ httpStatus: 429, body: fixture('send-error-130429') })).toMatchObject({ class: 'retryable', minDelayMs: 60000, code: '130429' });
    });

    it.each([190, 10, 200, 250, 299])('token/permiso %i -> retryable', (c) => {
        expect(classifyMetaError({ httpStatus: 401, body: errBody(c) }).class).toBe('retryable');
    });

    it('fixture send-error-190 -> retryable', () => {
        expect(classifyMetaError({ httpStatus: 401, body: fixture('send-error-190') })).toMatchObject({ class: 'retryable', code: '190' });
    });

    it('131047 -> template_required (fixture)', () => {
        expect(classifyMetaError({ httpStatus: 400, body: fixture('send-error-131047') })).toMatchObject({ class: 'template_required', code: '131047' });
    });

    it.each([100, 131008, 131009, 131026, 131030, 131051, 132000, 132012, 133010])('codigo %i -> permanent', (c) => {
        expect(classifyMetaError({ httpStatus: 400, body: errBody(c) }).class).toBe('permanent');
    });

    it('fixture send-error-100 -> permanent', () => {
        expect(classifyMetaError({ httpStatus: 400, body: fixture('send-error-100') })).toMatchObject({ class: 'permanent', code: '100' });
    });

    it('otro 4xx sin codigo conocido -> permanent', () => {
        expect(classifyMetaError({ httpStatus: 404, body: null }).class).toBe('permanent');
        expect(classifyMetaError({ httpStatus: 400, body: errBody(999999) }).class).toBe('permanent');
    });

    it('forma desconocida (200 sin error, body basura) -> retryable por defecto seguro', () => {
        expect(classifyMetaError({ httpStatus: 200, body: 'basura' }).class).toBe('retryable');
        expect(classifyMetaError({ httpStatus: null, body: undefined }).class).toBe('retryable');
    });

    it('trunca message a 500 chars', () => {
        const r = classifyMetaError({ httpStatus: 400, body: errBody(100, 'x'.repeat(2000)) });
        expect(r.message).toHaveLength(500);
    });

    it('message nunca contiene el token Bearer / access_token', () => {
        const secretish = 'EAAB' + 'Q'.repeat(40);
        const r = classifyMetaError({ httpStatus: 401, body: errBody(190, `Bad token ${secretish} Authorization: Bearer ${secretish}`) });
        expect(r.message).not.toContain(secretish);
        expect(r.message).toContain('[redacted]');
    });
});

describe('nextAttemptDelayMs (D5)', () => {
    it('rand=1 da la base completa 30*2^(n-1) s', () => {
        const expected = [30, 60, 120, 240, 480, 960, 1920, 3600];
        expected.forEach((s, i) => expect(nextAttemptDelayMs(i + 1, 1)).toBe(s * 1000));
    });
    it('rand=0 da la mitad (equal jitter)', () => {
        const expected = [15, 30, 60, 120, 240, 480, 960, 1800];
        expected.forEach((s, i) => expect(nextAttemptDelayMs(i + 1, 0)).toBe(s * 1000));
    });
    it('tope de 3600s para intentos grandes', () => {
        expect(nextAttemptDelayMs(20, 1)).toBe(3_600_000);
        expect(nextAttemptDelayMs(1000, 1)).toBe(3_600_000);
    });
    it('piso aplicado despues del jitter', () => {
        expect(nextAttemptDelayMs(1, 0, 60000)).toBe(60000);
        expect(nextAttemptDelayMs(8, 1, 60000)).toBe(3_600_000);
    });
    it('attempt <= 0 se trata como 1', () => {
        expect(nextAttemptDelayMs(0, 1)).toBe(30_000);
        expect(nextAttemptDelayMs(-5, 0)).toBe(15_000);
    });
    it('cota superior monotona no decreciente', () => {
        let prev = 0;
        for (let n = 1; n <= 12; n++) {
            const d = nextAttemptDelayMs(n, 1);
            expect(d).toBeGreaterThanOrEqual(prev);
            prev = d;
        }
    });
    it('rand fuera de [0,1] se acota', () => {
        expect(nextAttemptDelayMs(1, 5)).toBe(30_000);
        expect(nextAttemptDelayMs(1, -1)).toBe(15_000);
    });
});
