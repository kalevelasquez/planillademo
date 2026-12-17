/**
 * Reglas puras de estado de un lote (R4a). Codifican la semantica CARACTERIZADA del codigo actual
 * (ProductManagementView: handleSaveStock / toggleProductAvailability), no una version "mejorada".
 */
import type { Product } from '../../../../services/productService';

type LotStatus = Product['status'];

/** Edicion de stock: `unavailable` se conserva (pausa manual); cualquier otro estado pasa a `active`. */
export const statusAfterStockEdit = (status: LotStatus): LotStatus =>
    status === 'unavailable' ? 'unavailable' : 'active';

/**
 * Toggle Dar de baja / Reactivar: `unavailable` -> SIEMPRE `active` (no restaura el estado previo, ni
 * siquiera si el lote era `incomplete`); `active` e `incomplete` -> `unavailable`.
 */
export const toggleTargetStatus = (status: LotStatus): LotStatus =>
    status === 'unavailable' ? 'active' : 'unavailable';

/** true => el menu ofrece "Dar de baja"; false (unavailable) => "Reactivar". */
export const canDarDeBaja = (status: LotStatus): boolean => status !== 'unavailable';

interface ImageGroupMember {
    id: string;
    name: string;
    caliber: string;
    quality: string;
    image_url?: string | null;
}

/**
 * La imagen aplica a todo el grupo (nombre sin distinguir mayusculas/espacios + calibre + calidad) mas el
 * propio producto. Devuelve un arreglo nuevo.
 */
export const applyGroupImage = <T extends ImageGroupMember>(
    rows: T[], product: ImageGroupMember, imageUrl: string | null
): T[] => {
    const norm = (s: string) => s.trim().toLowerCase();
    const sameGroup = (x: ImageGroupMember) =>
        x.id === product.id ||
        (x.caliber === product.caliber && x.quality === product.quality && norm(x.name) === norm(product.name));
    return rows.map(x => (sameGroup(x) ? { ...x, image_url: imageUrl } : x));
};

/** Igual que `applyGroupImage` pero para la unidad de venta (`sale_unit`; null = usar la del tenant). */
export const applyGroupUnit = <T extends ImageGroupMember>(
    rows: T[], product: ImageGroupMember, unit: string | null
): T[] => {
    const norm = (s: string) => s.trim().toLowerCase();
    const sameGroup = (x: ImageGroupMember) =>
        x.id === product.id ||
        (x.caliber === product.caliber && x.quality === product.quality && norm(x.name) === norm(product.name));
    return rows.map(x => (sameGroup(x) ? { ...x, sale_unit: unit } : x));
};
