/**
 * supabase/functions/_shared/whatsappKeywords.ts
 * Clasificador puro de palabras clave del bot (2a): baja (BAJA/STOP/PARAR/CANCELAR) y alta (SI).
 * Solo coincidencia EXACTA tras normalizar: "cancelar mi pedido" NO es una baja.
 */

export type Intent = 'opt_out' | 'opt_in_yes' | 'no' | 'exit' | 'restart' | 'confirm' | 'other';

const OPT_OUT = new Set(['BAJA', 'STOP', 'PARAR', 'CANCELAR']);
const OPT_IN = new Set(['SI']);
const NO = new Set(['NO']);
const EXIT = new Set(['SALIR']);
const RESTART = new Set(['REINICIAR']);
const CONFIRM = new Set(['CONFIRMAR']);

/** Recorta, quita acentos (NFD), pasa a mayusculas, elimina puntuacion y colapsa espacios. */
export function normalizeKeyword(body: string): string {
    return body
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9\s]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

export function classifyKeyword(body: string | null): Intent {
    if (body === null) return 'other';
    const k = normalizeKeyword(body);
    if (OPT_OUT.has(k)) return 'opt_out';
    if (OPT_IN.has(k)) return 'opt_in_yes';
    if (NO.has(k)) return 'no';
    if (EXIT.has(k)) return 'exit';
    if (RESTART.has(k)) return 'restart';
    if (CONFIRM.has(k)) return 'confirm';
    return 'other';
}
