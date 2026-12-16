/**
 * supabase/functions/_shared/whatsappRetry.ts
 * Clasificacion de errores de Meta (design D6) y backoff exponencial con jitter (D5).
 */

export type ErrorClass = 'retryable' | 'permanent' | 'template_required';

export interface ClassifiedError {
    class: ErrorClass;
    code: string;
    message: string;
    minDelayMs?: number;
}

export interface ClassifyInput {
    httpStatus: number | null;
    body: unknown;
    networkError?: unknown;
}

const MAX_MESSAGE_LEN = 500;
const RATE_LIMIT_FLOOR_MS = 60_000;

const RETRYABLE_CODES = new Set([1, 2, 131000, 131016, 133004]);
const RATE_LIMIT_CODES = new Set([4, 80007, 130429, 131056]);
const TOKEN_CODES = new Set([190, 10]);
const PERMANENT_CODES = new Set([100, 131008, 131009, 131026, 131030, 131051, 133010]);

/** Quita tokens de acceso de cualquier texto que pueda terminar en un log o en la DB. */
function sanitize(text: string): string {
    return text
        .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
        .replace(/access_token=[^&\s"]+/gi, 'access_token=[redacted]')
        .replace(/\bEAA[A-Za-z0-9]{8,}/g, '[redacted]')
        .slice(0, MAX_MESSAGE_LEN);
}

function extractError(body: unknown): { code: number | null; message: string } {
    if (typeof body === 'object' && body !== null) {
        const err = (body as { error?: unknown }).error;
        if (typeof err === 'object' && err !== null) {
            const e = err as { code?: unknown; message?: unknown };
            const code = typeof e.code === 'number' ? e.code : typeof e.code === 'string' && /^\d+$/.test(e.code) ? Number(e.code) : null;
            return { code, message: typeof e.message === 'string' ? e.message : '' };
        }
    }
    return { code: null, message: '' };
}

function isTimeout(e: unknown): boolean {
    const name = typeof e === 'object' && e !== null ? (e as { name?: unknown }).name : undefined;
    return name === 'AbortError' || name === 'TimeoutError';
}

export function classifyMetaError(input: ClassifyInput): ClassifiedError {
    const { httpStatus, body, networkError } = input;

    if (networkError !== undefined && networkError !== null) {
        const timeout = isTimeout(networkError);
        const raw = networkError instanceof Error ? networkError.message : 'network error';
        return { class: 'retryable', code: timeout ? 'timeout' : 'network', message: sanitize(raw) };
    }

    const { code, message } = extractError(body);
    const text = sanitize(message || (code !== null ? `meta error ${code}` : `http ${httpStatus ?? 'unknown'}`));
    const codeStr = code !== null ? String(code) : httpStatus !== null ? String(httpStatus) : 'unknown';

    if (code !== null) {
        if (code === 131047) return { class: 'template_required', code: codeStr, message: text };
        if (RATE_LIMIT_CODES.has(code)) return { class: 'retryable', code: codeStr, message: text, minDelayMs: RATE_LIMIT_FLOOR_MS };
        if (RETRYABLE_CODES.has(code) || TOKEN_CODES.has(code) || (code >= 200 && code <= 299)) {
            return { class: 'retryable', code: codeStr, message: text };
        }
        if (PERMANENT_CODES.has(code) || (code >= 132000 && code <= 132999)) {
            return { class: 'permanent', code: codeStr, message: text };
        }
    }

    if (httpStatus === 429) return { class: 'retryable', code: codeStr, message: text, minDelayMs: RATE_LIMIT_FLOOR_MS };
    if (httpStatus !== null && httpStatus >= 500) return { class: 'retryable', code: codeStr, message: text };
    if (httpStatus !== null && httpStatus >= 400) return { class: 'permanent', code: codeStr, message: text };

    // Forma desconocida (p. ej. 200 sin error reconocible): default seguro = reintentar.
    return { class: 'retryable', code: codeStr, message: text };
}

const BASE_DELAY_S = 30;
const CAP_DELAY_S = 3600;

/** min(3600, 30*2^(n-1)) s x (0.5 + 0.5*rand); el piso se aplica despues del jitter. */
export function nextAttemptDelayMs(attempt: number, rand: number, floorMs = 0): number {
    const n = Math.min(Math.max(Math.floor(attempt) || 1, 1), 30);
    const r = Math.min(Math.max(rand, 0), 1);
    const baseS = Math.min(CAP_DELAY_S, BASE_DELAY_S * 2 ** (n - 1));
    return Math.max(Math.round(baseS * 1000 * (0.5 + 0.5 * r)), floorMs);
}
