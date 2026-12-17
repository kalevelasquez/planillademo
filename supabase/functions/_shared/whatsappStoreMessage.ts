/**
 * supabase/functions/_shared/whatsappStoreMessage.ts
 * Parser puro del mensaje prellenado de la tienda ("Pedir por WhatsApp", E3 de 2b).
 *  - `Pedido: N` (mayusculas/espacios/`#` tolerantes, texto extra permitido) -> {kind:'order', number}
 *  - `Pedido:` sin numero, o solo "Pedido" -> {kind:'store_no_number'} (ruta degradada de la tienda, 3c)
 *  - cualquier otra cosa (incl. "quiero hacer un pedido de aguacate") -> null (no es un mensaje de tienda)
 */

export type StoreMessage = { kind: 'order'; number: string } | { kind: 'store_no_number' } | null;

const ORDER_RE = /\bpedido\s*[:#]\s*#?\s*(\d{1,12})(?!\d)/i;
// "Pedido:" o "Pedido #" seguido de algo que no es un numero valido (o nada).
const MARKER_RE = /\bpedido\s*[:#]/i;
const ONLY_WORD_RE = /^[^\p{L}\p{N}]*pedido[^\p{L}\p{N}]*$/iu;

export function parseStoreMessage(body: string): StoreMessage {
    if (typeof body !== 'string') return null;
    const text = body.trim();
    if (text === '') return null;
    const m = ORDER_RE.exec(text);
    if (m) return { kind: 'order', number: m[1] };
    if (MARKER_RE.test(text) || ONLY_WORD_RE.test(text)) return { kind: 'store_no_number' };
    return null;
}
