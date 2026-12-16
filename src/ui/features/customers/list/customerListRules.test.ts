import { describe, it, expect } from 'vitest';
import {
    chipToFilters, filtersToChip, applyChip, customerCity, isBulkEligible,
    buildCustomerMenuItems, priceBadgeVariant, bannerMode, allEligibleSelected,
} from './customerListRules';

describe('allEligibleSelected (ACL-04 seleccionar todos)', () => {
    const rows = [
        { id: 'a', source: null },
        { id: 'b', source: null },
        { id: 'g', source: 'whatsapp' },
    ] as never[];
    it('true cuando todos los elegibles estan seleccionados (el invitado no cuenta)', () => {
        expect(allEligibleSelected(rows, new Set(['a', 'b']))).toBe(true);
    });
    it('false si falta alguno elegible', () => {
        expect(allEligibleSelected(rows, new Set(['a']))).toBe(false);
    });
    it('false sin filas elegibles o sin filas', () => {
        expect(allEligibleSelected([{ id: 'g', source: 'whatsapp' }] as never[], new Set())).toBe(false);
        expect(allEligibleSelected([], new Set())).toBe(false);
    });
});

const PERMS_ADMIN = { canAssignSeller: true, isAdmin: true, isSupervisor: false };
const PERMS_SELLER = { canAssignSeller: false, isAdmin: false, isSupervisor: false };
const CUSTOMER = { source: null, auth_user_id: null, linked_at: null, status: 'activo' as const };
const ids = (items: { id: string }[]) => items.map((i) => i.id);

describe('chipToFilters / filtersToChip (ACL-02)', () => {
    it.each([
        ['', {}],
        ['mayoreo', { price_type: 'mayoreo' }],
        ['cliente', { price_type: 'cliente' }],
        ['empleado', { price_type: 'empleado' }],
        ['inactivos', { status: 'inactivo' }],
    ] as const)('chip %j -> filtros %j', (chip, filters) => {
        expect(chipToFilters(chip)).toEqual(filters);
    });

    it.each([
        [{}, ''],
        [{ hideGuests: true }, ''],
        [{ price_type: 'mayoreo' }, 'mayoreo'],
        [{ price_type: 'empleado', hideGuests: false }, 'empleado'],
        [{ status: 'inactivo' }, 'inactivos'],
        // estado activo explicito no es un chip del listado: cae en "Todos"
        [{ status: 'activo' }, ''],
    ] as const)('filtros %j -> chip %j', (filters, chip) => {
        expect(filtersToChip(filters)).toBe(chip);
    });

    it('ida y vuelta: filtersToChip(chipToFilters(c)) === c para cada chip', () => {
        for (const c of ['', 'mayoreo', 'cliente', 'empleado', 'inactivos'] as const) {
            expect(filtersToChip(chipToFilters(c))).toBe(c);
        }
    });
});

describe('applyChip', () => {
    it('conserva hideGuests y reemplaza el chip anterior', () => {
        expect(applyChip({ hideGuests: false, price_type: 'mayoreo' }, 'inactivos')).toEqual({ hideGuests: false, status: 'inactivo' });
    });

    it('"Todos" limpia precio, estado y sin-vendedor, y deja hideGuests', () => {
        expect(applyChip({ hideGuests: true, price_type: 'cliente', unassigned: true, status: 'inactivo' }, '')).toEqual({ hideGuests: true });
    });

    it('un chip de precio descarta el filtro de inactivos previo', () => {
        const res = applyChip({ hideGuests: true, status: 'inactivo' }, 'empleado');
        expect(res).toEqual({ hideGuests: true, price_type: 'empleado' });
        expect('status' in res).toBe(false);
    });
});

describe('customerCity (ACL-04)', () => {
    it('municipio gana sobre departamento', () => {
        expect(customerCity({ municipality: 'Soyapango', department: 'San Salvador' })).toBe('Soyapango');
    });
    it('sin municipio usa el departamento', () => {
        expect(customerCity({ municipality: null, department: 'La Libertad' })).toBe('La Libertad');
    });
    it('vacios o espacios -> "—"', () => {
        expect(customerCity({ municipality: '  ', department: '' })).toBe('—');
        expect(customerCity({})).toBe('—');
    });
});

describe('isBulkEligible (ACL-10)', () => {
    it('invitado de WhatsApp NO es elegible', () => {
        expect(isBulkEligible({ source: 'whatsapp' })).toBe(false);
    });
    it('cliente normal (source null o ausente) es elegible', () => {
        expect(isBulkEligible({ source: null })).toBe(true);
        expect(isBulkEligible({})).toBe(true);
    });
});

describe('buildCustomerMenuItems (ACL-07, ACL-08)', () => {
    it('admin con cliente activo sin vinculo: orden completo y Desactivar al final con separador', () => {
        const items = buildCustomerMenuItems(CUSTOMER, PERMS_ADMIN);
        expect(ids(items)).toEqual(['order', 'assign', 'history', 'edit', 'link', 'deactivate']);
        expect(items[0].tone).toBe('primary');
        const last = items[items.length - 1];
        expect(last).toMatchObject({ id: 'deactivate', tone: 'destructive', separatorBefore: true });
    });

    it('vendedor: sin Asignar vendedor ni Vincular', () => {
        const items = ids(buildCustomerMenuItems(CUSTOMER, PERMS_SELLER));
        expect(items).toEqual(['order', 'history', 'edit', 'deactivate']);
    });

    it('cliente vinculado ofrece Desvincular en vez de Vincular', () => {
        const items = ids(buildCustomerMenuItems({ ...CUSTOMER, auth_user_id: 'u1', linked_at: '2026-12-01T00:00:00Z' }, PERMS_ADMIN));
        expect(items).toContain('unlink');
        expect(items).not.toContain('link');
    });

    it('invitado de WhatsApp: sin acciones de vinculo aunque sea admin', () => {
        const items = ids(buildCustomerMenuItems({ ...CUSTOMER, source: 'whatsapp' }, PERMS_ADMIN));
        expect(items).not.toContain('link');
        expect(items).not.toContain('unlink');
    });

    it('supervisor ve Vincular; canAssignSeller solo agrega Asignar', () => {
        const items = ids(buildCustomerMenuItems(CUSTOMER, { canAssignSeller: true, isAdmin: false, isSupervisor: true }));
        expect(items).toEqual(['order', 'assign', 'history', 'edit', 'link', 'deactivate']);
    });

    it('cliente inactivo: Reactivar (no destructivo) en lugar de Desactivar', () => {
        const items = buildCustomerMenuItems({ ...CUSTOMER, status: 'inactivo' }, PERMS_ADMIN);
        expect(ids(items)).not.toContain('deactivate');
        expect(items[items.length - 1]).toMatchObject({ id: 'reactivate', separatorBefore: true });
        expect(items[items.length - 1].tone).not.toBe('destructive');
    });
});

describe('priceBadgeVariant (D13)', () => {
    it.each([['mayoreo', 'info'], ['cliente', 'ok'], ['empleado', 'accent']] as const)('%s -> %s', (price, variant) => {
        expect(priceBadgeVariant(price)).toBe(variant);
    });
    it('sin lista definida cae en "cliente"', () => {
        expect(priceBadgeVariant(undefined)).toBe('ok');
    });
});

describe('bannerMode (ACL-09 + resolucion: todos sin vendedor)', () => {
    const flags = { canAssignSeller: true };
    it('oculto sin permiso aunque haya sin vendedor', () => {
        expect(bannerMode({ unassigned: 5, eligible: 9 }, { canAssignSeller: false })).toBe('hidden');
    });
    it('oculto con 0 sin vendedor', () => {
        expect(bannerMode({ unassigned: 0, eligible: 9 }, flags)).toBe('hidden');
    });
    it('oculto mientras los conteos cargan (null)', () => {
        expect(bannerMode(null, flags)).toBe('hidden');
    });
    it('"some" cuando solo parte de los elegibles no tiene vendedor', () => {
        expect(bannerMode({ unassigned: 3, eligible: 9 }, flags)).toBe('some');
    });
    it('"all" cuando TODOS los elegibles carecen de vendedor', () => {
        expect(bannerMode({ unassigned: 4, eligible: 4 }, flags)).toBe('all');
    });
});
