import { describe, expect, it } from 'vitest';
import { MINIMAL_ORDER_STATUSES, noticeAllowed } from './whatsappNoticeMatrix.ts';

const STATUSES = ['Approved', 'In Preparation', 'Delivered', 'Cancelled'] as const;
const ev = (status: string) => ({ order_status: status, vars: { order_number: '1' } });

describe('noticeAllowed (D13: espejo TS de whatsapp_utility_notice_allowed)', () => {
    it('lista minima = In Preparation + Cancelled', () => {
        expect([...MINIMAL_ORDER_STATUSES].sort()).toEqual(['Cancelled', 'In Preparation']);
    });

    it.each(STATUSES)('opted_in recibe TODO (%s)', (st) => {
        expect(noticeAllowed('opted_in', 'order_status', ev(st))).toBe(true);
    });
    it.each(STATUSES)('opted_out no recibe nada (%s)', (st) => {
        expect(noticeAllowed('opted_out', 'order_status', ev(st))).toBe(false);
    });
    it.each([['minimal'], [null], ['unknown'], [undefined], ['']])('nivel %s = minimo (solo In Preparation y Cancelled)', (level) => {
        expect(noticeAllowed(level as string | null, 'order_status', ev('Approved'))).toBe(false);
        expect(noticeAllowed(level as string | null, 'order_status', ev('In Preparation'))).toBe(true);
        expect(noticeAllowed(level as string | null, 'order_status', ev('Delivered'))).toBe(false);
        expect(noticeAllowed(level as string | null, 'order_status', ev('Cancelled'))).toBe(true);
    });
    it('filas legadas sin order_status fallan seguro (no se envian salvo opted_in)', () => {
        expect(noticeAllowed('minimal', 'order_status', { vars: {} })).toBe(false);
        expect(noticeAllowed(null, 'order_status', null)).toBe(false);
        expect(noticeAllowed('minimal', 'order_status', 'texto')).toBe(false);
        expect(noticeAllowed('opted_in', 'order_status', { vars: {} })).toBe(true);
    });
    it('otros eventos utility con nivel < opted_in no se envian', () => {
        expect(noticeAllowed('minimal', 'reminder', ev('Cancelled'))).toBe(false);
        expect(noticeAllowed(null, null, ev('Cancelled'))).toBe(false);
        expect(noticeAllowed('opted_in', 'reminder', {})).toBe(true);
    });
});
