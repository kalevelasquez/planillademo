import { useCallback, useState } from 'react';
import { MAX_ORDER_ITEMS, getProductsByKeys, type MyOrder, type StoreProduct } from '../../../../services/storeService';
import { useCartStore, type AddManyLine } from '../../../../store/cartStore';

/** Resultado de repetir un pedido (nombres legibles para mostrar al cliente). */
export interface ReorderOutcome {
    /** Lineas del carrito que se crearon o a las que se sumo cantidad. */
    addedCount: number;
    /** Sin key, ausentes del catalogo actual (renombrados/inactivos) o Agotados. */
    unavailable: string[];
    /** Disponibles que no entraron por el tope de 30 lineas del carrito. */
    overLimit: string[];
}

interface Entry {
    key: string | null;
    name: string;
    qty: number;
}

/** Un pedido => entradas unicas por product_key (suma cantidades). Los items sin key quedan aparte, en orden. */
const toEntries = (order: MyOrder): Entry[] => {
    const entries: Entry[] = [];
    const byKey = new Map<string, Entry>();
    for (const it of order.items) {
        if (!it.productKey) {
            entries.push({ key: null, name: it.name, qty: it.quantity });
            continue;
        }
        const known = byKey.get(it.productKey);
        if (known) {
            known.qty += it.quantity;
            continue;
        }
        const entry: Entry = { key: it.productKey, name: it.name, qty: it.quantity };
        byKey.set(it.productKey, entry);
        entries.push(entry);
    }
    return entries;
};

const chunk = <T,>(list: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
};

/**
 * "Repetir pedido": cruza los items del historial (por product_key, nunca por id de lote) con el catalogo
 * ACTUAL, suma al carrito lo disponible con la cantidad original y precio actual, y devuelve lo que no
 * pudo agregar. No crea ningun pedido: el servidor revalida todo en el checkout. Si el catalogo falla, el
 * error se propaga y el carrito no se toca.
 */
export function useReorder() {
    const [pending, setPending] = useState(false);

    const reorder = useCallback(async (order: MyOrder): Promise<ReorderOutcome> => {
        setPending(true);
        try {
            const entries = toEntries(order);
            const keys = entries.flatMap((e) => (e.key ? [e.key] : []));
            const catalog = new Map<string, StoreProduct>();
            if (keys.length > 0) {
                const batches = await Promise.all(chunk(keys, MAX_ORDER_ITEMS).map((ks) => getProductsByKeys(ks)));
                for (const p of batches.flat()) catalog.set(p.productKey, p);
            }

            const unavailable: string[] = [];
            const lines: AddManyLine[] = [];
            const nameByKey = new Map<string, string>();
            for (const e of entries) {
                const product = e.key ? catalog.get(e.key) : undefined;
                if (!e.key || !product || product.availability !== 'Disponible') {
                    unavailable.push(e.name);
                    continue;
                }
                lines.push({ product, qty: e.qty });
                nameByKey.set(e.key, e.name);
            }

            const result = useCartStore.getState().addMany(lines);
            return {
                addedCount: result.added.length + result.merged.length,
                unavailable,
                overLimit: result.overLimit.map((k) => nameByKey.get(k) ?? k),
            };
        } finally {
            setPending(false);
        }
    }, []);

    return { reorder, pending };
}
