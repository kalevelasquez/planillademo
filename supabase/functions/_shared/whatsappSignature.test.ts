// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { hmacSha256Hex, signMetaBody, timingSafeEqual, verifyMetaSignature } from './whatsappSignature.ts';

// Secreto de PRUEBA, solo para tests. No es un secreto real.
const TEST_SECRET = 'test-only-app-secret-not-real';
const enc = (s: string) => new TextEncoder().encode(s);
const BODY = '{"object":"whatsapp_business_account","entry":[]}';

describe('hmacSha256Hex', () => {
    it('coincide con el vector RFC 4231 (caso 2)', async () => {
        expect(await hmacSha256Hex('Jefe', enc('what do ya want for nothing?'))).toBe(
            '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
        );
    });
    it('cambia con el secreto', async () => {
        const a = await hmacSha256Hex('k1', enc('x'));
        const b = await hmacSha256Hex('k2', enc('x'));
        expect(a).toHaveLength(64);
        expect(a).not.toBe(b);
    });
});

describe('timingSafeEqual', () => {
    it('true para contenido igual', () => {
        expect(timingSafeEqual(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 3))).toBe(true);
    });
    it('false para contenido distinto de igual largo', () => {
        expect(timingSafeEqual(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 4))).toBe(false);
    });
    it('false para largos distintos', () => {
        expect(timingSafeEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 2, 3))).toBe(false);
        expect(timingSafeEqual(new Uint8Array(0), Uint8Array.of(0))).toBe(false);
    });
});

describe('verifyMetaSignature / signMetaBody', () => {
    it('firma valida', async () => {
        const header = await signMetaBody(enc(BODY), TEST_SECRET);
        expect(header.startsWith('sha256=')).toBe(true);
        expect(await verifyMetaSignature(enc(BODY), header, TEST_SECRET)).toBe(true);
    });

    it('firma de otro secreto es invalida', async () => {
        const header = await signMetaBody(enc(BODY), 'otro-secreto-de-prueba');
        expect(await verifyMetaSignature(enc(BODY), header, TEST_SECRET)).toBe(false);
    });

    it('un byte alterado invalida', async () => {
        const header = await signMetaBody(enc(BODY), TEST_SECRET);
        const tampered = enc(BODY);
        tampered[5] ^= 0x01;
        expect(await verifyMetaSignature(tampered, header, TEST_SECRET)).toBe(false);
    });

    it('re-serializacion con espacios invalida', async () => {
        const header = await signMetaBody(enc(BODY), TEST_SECRET);
        const reserialized = JSON.stringify(JSON.parse(BODY), null, 2);
        expect(await verifyMetaSignature(enc(reserialized), header, TEST_SECRET)).toBe(false);
    });

    it.each([
        ['null', null],
        ['vacio', ''],
        ['sin prefijo', 'abcdef0123'],
        ['prefijo erroneo', 'sha1=abcdef'],
        ['no hex', 'sha256=zzzz' + 'z'.repeat(60)],
        ['largo incorrecto', 'sha256=abcd'],
        ['solo prefijo', 'sha256='],
    ])('header %s devuelve false sin lanzar', async (_n, header) => {
        await expect(verifyMetaSignature(enc(BODY), header as string | null, TEST_SECRET)).resolves.toBe(false);
    });

    it('politica: hex en mayusculas se acepta (case-insensitive)', async () => {
        const header = await signMetaBody(enc(BODY), TEST_SECRET);
        const upper = 'sha256=' + header.slice(7).toUpperCase();
        expect(await verifyMetaSignature(enc(BODY), upper, TEST_SECRET)).toBe(true);
    });

    it('secreto vacio nunca valida', async () => {
        const header = await signMetaBody(enc(BODY), TEST_SECRET);
        expect(await verifyMetaSignature(enc(BODY), header, '')).toBe(false);
    });
});
