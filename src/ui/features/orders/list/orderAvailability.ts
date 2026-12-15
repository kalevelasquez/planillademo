export interface AvailabilityItem {
    product_id: string;
    quantity: number;
    products?: { available_quantity?: number | null; status?: string | null } | null;
}

export type Availability =
    | { kind: 'ok' }
    | { kind: 'short'; missingProducts: number; shortProductIds: Set<string> };

/**
 * Refleja `approve_web_order`: agrupa por product_id (lote compartido) sumando cantidades;
 * falta si la suma supera `available_quantity` o el producto no esta `active`.
 */
export const computeAvailability = (items: AvailabilityItem[] | undefined | null): Availability => {
    const grouped = new Map<string, { qty: number; available: number; active: boolean }>();
    for (const item of items ?? []) {
        const prev = grouped.get(item.product_id);
        const qty = (prev?.qty ?? 0) + Number(item.quantity ?? 0);
        grouped.set(item.product_id, {
            qty,
            available: Number(item.products?.available_quantity ?? 0),
            active: item.products?.status === 'active',
        });
    }

    const shortProductIds = new Set<string>();
    for (const [productId, g] of grouped) {
        if (!g.active || g.qty > g.available) shortProductIds.add(productId);
    }

    return shortProductIds.size === 0
        ? { kind: 'ok' }
        : { kind: 'short', missingProducts: shortProductIds.size, shortProductIds };
};
