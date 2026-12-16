import type { Customer, CustomerCounts, CustomerFilters } from '../../../../services/customerService';
import type { BadgeVariant } from '../../../components/Badge';
import { canManageCustomerLink } from '../components/customerLinkRules';

/** Chips del listado de Clientes (single-select). `''` = Todos. */
export type CustomerChip = '' | 'mayoreo' | 'cliente' | 'empleado' | 'inactivos';

export const CUSTOMER_CHIPS: readonly CustomerChip[] = ['', 'mayoreo', 'cliente', 'empleado', 'inactivos'];

/** Filtros que aporta cada chip (sin hideGuests ni busqueda). */
export const chipToFilters = (chip: CustomerChip): Pick<CustomerFilters, 'price_type' | 'status'> => {
    if (chip === 'inactivos') return { status: 'inactivo' };
    if (chip === '') return {};
    return { price_type: chip };
};

/** Inversa de `chipToFilters`: el chip activo segun los filtros del store. */
export const filtersToChip = (filters: CustomerFilters): CustomerChip => {
    if (filters.status === 'inactivo') return 'inactivos';
    if (filters.price_type === 'mayoreo' || filters.price_type === 'cliente' || filters.price_type === 'empleado') return filters.price_type;
    return '';
};

/** Cambia de chip conservando solo la preferencia de invitados (descarta precio/estado/sin-vendedor previos). */
export const applyChip = (filters: CustomerFilters, chip: CustomerChip): CustomerFilters => ({
    hideGuests: filters.hideGuests,
    ...chipToFilters(chip),
});

/** Ciudad de la fila: municipio, si no departamento, si no "—". */
export const customerCity = (c: Pick<Customer, 'municipality' | 'department'>): string =>
    c.municipality?.trim() || c.department?.trim() || '—';

/** Solo los clientes reales se pueden seleccionar para asignacion en grupo (no invitados de WhatsApp). */
export const isBulkEligible = (c: Pick<Customer, 'source'>): boolean => c.source !== 'whatsapp';

/** True si todos los clientes elegibles visibles estan seleccionados (y hay al menos uno). */
export const allEligibleSelected = (customers: Customer[], selectedIds: ReadonlySet<string>): boolean => {
    const eligible = customers.filter(isBulkEligible);
    return eligible.length > 0 && eligible.every((c) => selectedIds.has(c.id));
};

const PRICE_VARIANTS: Record<Customer['price_type'], BadgeVariant> = {
    mayoreo: 'info',
    cliente: 'ok',
    empleado: 'accent',
};

export const priceBadgeVariant = (price: Customer['price_type'] | undefined): BadgeVariant =>
    PRICE_VARIANTS[price ?? 'cliente'] ?? 'ok';

export type CustomerMenuId = 'order' | 'assign' | 'history' | 'edit' | 'link' | 'unlink' | 'deactivate' | 'reactivate';

export interface CustomerMenuEntry {
    id: CustomerMenuId;
    tone?: 'primary' | 'destructive';
    separatorBefore?: boolean;
}

/** Acciones del menu de fila segun permisos y estado (ACL-07/08). Sin i18n ni iconos: el componente los resuelve. */
export const buildCustomerMenuItems = (
    customer: Pick<Customer, 'source' | 'auth_user_id' | 'linked_at' | 'status'>,
    perms: { canAssignSeller: boolean; isAdmin: boolean; isSupervisor: boolean },
): CustomerMenuEntry[] => {
    const items: CustomerMenuEntry[] = [{ id: 'order', tone: 'primary' }];
    if (perms.canAssignSeller) items.push({ id: 'assign' });
    items.push({ id: 'history' }, { id: 'edit' });
    if (canManageCustomerLink(customer, perms)) items.push({ id: customer.linked_at ? 'unlink' : 'link' });
    items.push(
        customer.status === 'activo'
            ? { id: 'deactivate', tone: 'destructive', separatorBefore: true }
            : { id: 'reactivate', separatorBefore: true },
    );
    return items;
};

export type BannerMode = 'hidden' | 'some' | 'all';

/**
 * Banner "sin vendedor" (ACL-09): oculto sin permiso, sin conteos o con 0; "all" cuando TODOS los clientes
 * elegibles (activos, no invitados) carecen de vendedor (copy distinto), "some" en otro caso.
 */
export const bannerMode = (
    counts: Pick<CustomerCounts, 'unassigned' | 'eligible'> | null,
    perms: { canAssignSeller: boolean },
): BannerMode => {
    if (!perms.canAssignSeller || !counts || counts.unassigned <= 0) return 'hidden';
    return counts.unassigned >= counts.eligible ? 'all' : 'some';
};
