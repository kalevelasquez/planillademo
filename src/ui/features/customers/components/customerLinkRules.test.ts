import { describe, it, expect } from 'vitest';
import { canManageCustomerLink } from './customerLinkRules';

const ADMIN = { isAdmin: true, isSupervisor: false };
const SUPERVISOR = { isAdmin: false, isSupervisor: true };
const SELLER = { isAdmin: false, isSupervisor: false };

const normal = { source: null, auth_user_id: null, linked_at: null };
const linked = { source: null, auth_user_id: 'u1', linked_at: '2026-12-01T00:00:00Z' };
const storeCreated = { source: null, auth_user_id: 'u2', linked_at: null };
const guest = { source: 'whatsapp' as const, auth_user_id: null, linked_at: null };

describe('canManageCustomerLink', () => {
    it('admin y supervisor pueden vincular una ficha normal y desvincular una vinculada', () => {
        expect(canManageCustomerLink(normal, ADMIN)).toBe(true);
        expect(canManageCustomerLink(normal, SUPERVISOR)).toBe(true);
        expect(canManageCustomerLink(linked, ADMIN)).toBe(true);
        expect(canManageCustomerLink(linked, SUPERVISOR)).toBe(true);
    });

    it('el vendedor nunca puede', () => {
        expect(canManageCustomerLink(normal, SELLER)).toBe(false);
        expect(canManageCustomerLink(linked, SELLER)).toBe(false);
    });

    it('invitado de WhatsApp: no, tampoco para admin ni si tuviera vinculo', () => {
        expect(canManageCustomerLink(guest, ADMIN)).toBe(false);
        expect(canManageCustomerLink({ ...guest, linked_at: '2026-12-01T00:00:00Z', auth_user_id: 'u1' }, ADMIN)).toBe(false);
    });

    it('ficha creada por la propia cuenta de tienda (auth_user_id sin linked_at): no', () => {
        expect(canManageCustomerLink(storeCreated, ADMIN)).toBe(false);
        expect(canManageCustomerLink(storeCreated, SUPERVISOR)).toBe(false);
    });
});
