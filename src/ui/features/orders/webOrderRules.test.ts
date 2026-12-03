import { describe, it, expect } from 'vitest';
import { isWebPending, isWhatsAppOrder, isGuestWhatsAppCustomer } from './webOrderRules';

describe('isWebPending', () => {
    it('true solo para origin web + Pending', () => {
        expect(isWebPending({ origin: 'web', status: 'Pending' })).toBe(true);
    });
    it.each([
        [{ origin: 'web', status: 'Approved' }],
        [{ origin: 'web', status: 'Cancelled' }],
        [{ origin: 'interno', status: 'Pending' }],
        [{ status: 'Pending' }],
        [null],
        [undefined],
    ])('false para %j', (o) => {
        expect(isWebPending(o as any)).toBe(false);
    });
});

describe('isWhatsAppOrder / isGuestWhatsAppCustomer (E4.2)', () => {
    it('isWhatsAppOrder: true solo con channel whatsapp', () => {
        expect(isWhatsAppOrder({ channel: 'whatsapp' })).toBe(true);
        expect(isWhatsAppOrder({ channel: 'tienda' })).toBe(false);
        expect(isWhatsAppOrder({})).toBe(false);
        expect(isWhatsAppOrder(null)).toBe(false);
        expect(isWhatsAppOrder(undefined)).toBe(false);
    });
    it('isGuestWhatsAppCustomer: true solo con source whatsapp', () => {
        expect(isGuestWhatsAppCustomer({ source: 'whatsapp' })).toBe(true);
        expect(isGuestWhatsAppCustomer({ source: null })).toBe(false);
        expect(isGuestWhatsAppCustomer({})).toBe(false);
        expect(isGuestWhatsAppCustomer(undefined)).toBe(false);
    });
});
