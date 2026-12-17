import { formatPhoneForDB } from '../../../utils/phoneUtils';
import { buildWhatsAppChatUrl } from '../../../utils/whatsappOrderMessage';

/** Folio partido para resaltar la cola: ultimo segmento tras '-', o los ultimos 4 caracteres. */
export const shortFolio = (orderNumber: string): { prefix: string; tail: string } => {
    const n = orderNumber ?? '';
    const dash = n.lastIndexOf('-');
    if (dash >= 0 && dash < n.length - 1) return { prefix: n.slice(0, dash + 1), tail: n.slice(dash + 1) };
    const cut = Math.max(0, n.length - 4);
    return { prefix: n.slice(0, cut), tail: n.slice(cut) };
};

interface GoodsItem {
    id?: string;
    quantity: number;
    products?: { id?: string; name?: string | null } | null;
}

export type GoodsSummary =
    | { kind: 'boxes'; boxes: number; name: string }
    | { kind: 'products'; count: number; names: string[] }
    | { kind: 'empty' };

/** Resumen de mercaderia de la tarjeta: cajas de un solo producto, o conteo de productos distintos. */
export const goodsSummary = (items: GoodsItem[] | null | undefined): GoodsSummary => {
    if (!items || items.length === 0) return { kind: 'empty' };
    const byProduct = new Map<string, { name: string; qty: number }>();
    items.forEach((item, i) => {
        const key = item.products?.id ?? item.products?.name ?? item.id ?? `idx-${i}`;
        const current = byProduct.get(key) ?? { name: item.products?.name ?? '', qty: 0 };
        current.qty += item.quantity;
        byProduct.set(key, current);
    });
    const groups = Array.from(byProduct.values());
    if (groups.length === 1) return { kind: 'boxes', boxes: groups[0].qty, name: groups[0].name };
    return { kind: 'products', count: groups.length, names: groups.map(g => g.name) };
};

interface AddressSource {
    address?: string | null;
    municipality?: string | null;
    department?: string | null;
}

/**
 * Busqueda de Google Maps desde el texto de la direccion; null si no hay direccion.
 * Si el pedido trae direccion propia (`orderAddress`) esa es toda la consulta; si no, la del cliente + lugar.
 */
export const mapsUrl = (customer: AddressSource | null | undefined, orderAddress?: string | null): string | null => {
    const own = orderAddress?.trim();
    const address = own || customer?.address?.trim();
    if (!address) return null;
    const query = (own ? [own] : [address, customer?.municipality, customer?.department])
        .map(part => part?.trim())
        .filter(Boolean)
        .join(', ');
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
};

/** `tel:+503XXXXXXXX` desde "XXXX-XXXX" o el formato DB "503XXXXXXXX"; null si no es valido. */
export const telUrl = (phone: string | null | undefined): string | null => {
    const digits = (phone ?? '').replace(/\D/g, '');
    if (/^503\d{8}$/.test(digits)) return `tel:+${digits}`;
    const db = formatPhoneForDB(digits);
    return db ? `tel:+${db}` : null;
};

/** "10 dic": dia y mes corto. Fecha invalida -> ''. */
export const shortDate = (iso: string, locale = 'es-SV'): string => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
};

/** Chat de WhatsApp (`wa.me/503XXXXXXXX`) del contacto; null si el telefono no es valido. */
export const whatsappUrl = (phone: string | null | undefined): string | null => {
    const tel = telUrl(phone);
    return tel ? buildWhatsAppChatUrl(tel.replace('tel:+', '')) : null;
};

/** "3 dic · 4:07 p. m.": dia, mes corto y hora. Fecha invalida -> ''. */
export const shortDateTime = (iso: string, locale = 'es-SV'): string => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const day = date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
    const time = date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    return `${day} · ${time}`;
};
