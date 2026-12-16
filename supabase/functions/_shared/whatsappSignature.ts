/**
 * supabase/functions/_shared/whatsappSignature.ts
 * Verificacion de X-Hub-Signature-256 (HMAC-SHA256 sobre los bytes crudos).
 * Solo Web Crypto (crypto.subtle): corre igual en Deno y en Node/vitest.
 */

const SIGNATURE_PREFIX = 'sha256=';
const HEX_SHA256 = /^[0-9a-fA-F]{64}$/;

function toHex(bytes: Uint8Array): string {
    let out = '';
    for (const b of bytes) out += b.toString(16).padStart(2, '0');
    return out;
}

function fromHex(hex: string): Uint8Array {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
}

async function hmacSha256(secret: string, bytes: Uint8Array): Promise<Uint8Array> {
    const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
    );
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
}

export async function hmacSha256Hex(secret: string, bytes: Uint8Array): Promise<string> {
    return toHex(await hmacSha256(secret, bytes));
}

/** Comparacion en tiempo constante respecto al contenido (el largo no es secreto). */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
}

/** Devuelve el valor del header `sha256=<hex>` para los bytes dados (tests y script de simulacion). */
export async function signMetaBody(raw: Uint8Array, secret: string): Promise<string> {
    return SIGNATURE_PREFIX + (await hmacSha256Hex(secret, raw));
}

/**
 * Valida el header contra los bytes crudos. Nunca lanza: cualquier anomalia devuelve false.
 * Politica: el hex se acepta en mayusculas o minusculas; secreto vacio nunca valida.
 */
export async function verifyMetaSignature(
    raw: Uint8Array,
    header: string | null,
    secret: string,
): Promise<boolean> {
    try {
        if (!secret || typeof header !== 'string' || !header.startsWith(SIGNATURE_PREFIX)) return false;
        const hex = header.slice(SIGNATURE_PREFIX.length);
        if (!HEX_SHA256.test(hex)) return false;
        const expected = await hmacSha256(secret, raw);
        return timingSafeEqual(expected, fromHex(hex));
    } catch {
        return false;
    }
}
