import { CONFIG } from '../config';

/**
 * whatsappOrderMessage.ts
 * ─────────────────────────────────────────────────────────────────
 * Mensaje de "Pedir por WhatsApp" de la tienda (design E.8). Puro y sin i18n propio: los textos
 * llegan como `labels`. Convenciones de `whatsappUtils.ts`: sin comillas dobles (ST-03) y URL
 * `wa.me/<digitos>?text=<encodeURIComponent>`.
 *
 * Largo de URL: `wa.me` tolera ~2000 caracteres. Se mide la URL FINAL (base + texto codificado)
 * contra `maxUrlLength` (1800). Encabezado, numero de pedido, total, nombre y direccion SIEMPRE
 * quedan; los items entran en orden mientras quepan junto con la linea "y N productos mas".
 */

export const DEFAULT_MAX_URL_LENGTH = 1800;
export const MAX_ADDRESS_IN_MESSAGE = 150;
const MAX_NAME_IN_MESSAGE = 120;

export interface WhatsAppOrderItem {
    name: string;
    caliber?: string | null;
    quality?: string | null;
    qty: number;
}

export interface WhatsAppOrderInput {
    /** `null`/ausente en el modo degradado: se omite la linea "Pedido:". */
    orderNumber?: string | null;
    items: WhatsAppOrderItem[];
    estimatedTotal: number;
    name?: string | null;
    address?: string | null;
}

export interface WhatsAppOrderLabels {
    header: string;
    order: string;
    name: string;
    address: string;
    /** Linea completa del total, p. ej. "Total estimado: $64.00 (sujeto a confirmacion)". */
    total: (amount: string) => string;
    /** Linea de items omitidos, p. ej. "y 5 productos mas". */
    more: (count: number) => string;
}

export interface WhatsAppOrderOptions {
    maxUrlLength?: number;
}

export interface WhatsAppOrderResult {
    url: string;
    text: string;
    /** Items que no entraron en el mensaje por el limite de URL. */
    omitted: number;
}

/** Sin comillas dobles (ST-03), sin caracteres de control y con espacios recortados. */
const clean = (value: string | null | undefined, max?: number): string => {
    // eslint-disable-next-line no-control-regex
    const s = (value ?? '').replace(/["“”]/g, '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    return max !== undefined ? s.slice(0, max) : s;
};

const formatAmount = (value: number): string => `$${(Number.isFinite(value) ? value : 0).toFixed(2)}`;

const itemLine = (item: WhatsAppOrderItem): string => {
    const detail = [clean(item.caliber), clean(item.quality)].filter(Boolean).join(', ');
    return `- ${item.qty} x ${clean(item.name)}${detail ? ` (${detail})` : ''}`;
};

const compose = (
    input: WhatsAppOrderInput,
    labels: WhatsAppOrderLabels,
    shown: WhatsAppOrderItem[],
): string => {
    const lines: string[] = [clean(labels.header)];
    const orderNumber = clean(input.orderNumber);
    if (orderNumber) lines.push(`${labels.order}: ${orderNumber}`);
    lines.push(...shown.map(itemLine));
    const omitted = input.items.length - shown.length;
    if (omitted > 0) lines.push(`- ${labels.more(omitted)}`);
    lines.push(clean(labels.total(formatAmount(input.estimatedTotal))));
    const name = clean(input.name, MAX_NAME_IN_MESSAGE);
    if (name) lines.push(`${labels.name}: ${name}`);
    const address = clean(input.address, MAX_ADDRESS_IN_MESSAGE);
    if (address) lines.push(`${labels.address}: ${address}`);
    return lines.join('\n');
};

const toDigits = (phone: string): string => phone.replace(/\D/g, '');

const urlPrefix = (phone: string): string => `${CONFIG.WHATSAPP_BASE_URL}${toDigits(phone)}?text=`;

/** Elige cuantos items entran en `maxUrlLength` y devuelve el texto resultante. */
function layout(
    input: WhatsAppOrderInput,
    labels: WhatsAppOrderLabels,
    phone: string,
    maxUrlLength: number,
): { text: string; shown: number } {
    const prefix = urlPrefix(phone);
    for (let k = input.items.length; k >= 0; k--) {
        const text = compose(input, labels, input.items.slice(0, k));
        if (prefix.length + encodeURIComponent(text).length <= maxUrlLength) return { text, shown: k };
    }
    // Lo esencial por si solo ya excede el limite: se entrega sin items (no hay mas que recortar).
    return { text: compose(input, labels, []), shown: 0 };
}

/**
 * Texto del pedido. Con `options.phone` mide el largo de la URL final y recorta items para que
 * entre en `maxUrlLength`; sin `phone` usa un telefono de 11 digitos como estimacion.
 */
export function buildWhatsAppOrderText(
    input: WhatsAppOrderInput,
    labels: WhatsAppOrderLabels,
    options: WhatsAppOrderOptions & { phone?: string } = {},
): string {
    return layout(input, labels, options.phone ?? '50300000000', options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH).text;
}

/** Link directo al chat `https://wa.me/<digitos>` (sin texto): para contacto, no para pedidos. */
export function buildWhatsAppChatUrl(phone: string): string {
    return `${CONFIG.WHATSAPP_BASE_URL}${toDigits(phone)}`;
}

/** URL `wa.me` con el texto codificado (`&`, `#`, emojis y acentos incluidos). */
export function buildWhatsAppOrderUrl(phone: string, text: string): string {
    return `${urlPrefix(phone)}${encodeURIComponent(text)}`;
}

/** Texto + URL + cuantos items se omitieron, todo medido contra el limite. */
export function buildWhatsAppOrder(
    phone: string,
    input: WhatsAppOrderInput,
    labels: WhatsAppOrderLabels,
    options: WhatsAppOrderOptions = {},
): WhatsAppOrderResult {
    const { text, shown } = layout(input, labels, phone, options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH);
    return { url: buildWhatsAppOrderUrl(phone, text), text, omitted: input.items.length - shown };
}
