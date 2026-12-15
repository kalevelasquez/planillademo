import { describe, it, expect } from 'vitest';
import { getOrderRowActions, type RowActionContext } from './orderRowActions';

const ALL: RowActionContext = { canApprove: true, canCancel: true, canDispatch: true, canDispatchEdit: true };
const NONE: RowActionContext = { canApprove: false, canCancel: false, canDispatch: false, canDispatchEdit: false };

const ids = (o: Parameters<typeof getOrderRowActions>[0], ctx: RowActionContext) =>
    getOrderRowActions(o, ctx).map((a) => a.id);

describe('getOrderRowActions', () => {
    it('Pending web: Aprobar, Asignar vendedor, Ver detalle, Escribir por WhatsApp | Rechazar', () => {
        const actions = getOrderRowActions({ status: 'Pending', origin: 'web' }, ALL);
        expect(actions.map((a) => a.id)).toEqual(['approve', 'assignSeller', 'viewDetail', 'contactWhatsApp', 'reject']);
        expect(actions[4].separatorBefore).toBe(true);
        expect(actions[4].tone).toBe('destructive');
        expect(actions[0].disabledReasonKey).toBeUndefined();
    });

    it('Pending web sin canApprove: ni Aprobar ni Rechazar', () => {
        expect(ids({ status: 'Pending', origin: 'web' }, NONE)).toEqual(['viewDetail', 'contactWhatsApp']);
    });

    it('Pending legacy interno: Aprobar deshabilitado con motivo, Asignar habilitado, Ver detalle | Cancelar', () => {
        const actions = getOrderRowActions({ status: 'Pending', origin: 'interno' }, ALL);
        expect(actions.map((a) => a.id)).toEqual(['approve', 'assignSeller', 'viewDetail', 'cancel']);
        expect(actions[0].disabledReasonKey).toBe('orders.list.legacyPendingReason');
        expect(actions[1].disabledReasonKey).toBeUndefined();
        expect(actions[3].separatorBefore).toBe(true);
    });

    it('Pending sin origin se trata como interno (legacy)', () => {
        const actions = getOrderRowActions({ status: 'Pending' }, ALL);
        expect(actions[0].disabledReasonKey).toBe('orders.list.legacyPendingReason');
    });

    it('Cancelar gateado por canCancel', () => {
        expect(ids({ status: 'Pending', origin: 'interno' }, { ...ALL, canCancel: false })).toEqual(['approve', 'assignSeller', 'viewDetail']);
        expect(ids({ status: 'Approved' }, { ...ALL, canCancel: false })).not.toContain('cancel');
    });

    it('Draft: Finalizar, Ver detalle, Duplicar | Eliminar', () => {
        const actions = getOrderRowActions({ status: 'Draft' }, ALL);
        expect(actions.map((a) => a.id)).toEqual(['finalize', 'viewDetail', 'duplicate', 'delete']);
        expect(actions[3].separatorBefore).toBe(true);
    });

    it('Approved: Enviar a preparacion, Asignar vendedor, WhatsApp, PDF, Duplicar | Cancelar', () => {
        const actions = getOrderRowActions({ status: 'Approved', origin: 'web' }, ALL);
        expect(actions.map((a) => a.id)).toEqual(['startPreparation', 'assignSeller', 'sendWhatsApp', 'viewPdf', 'duplicate', 'cancel']);
        expect(actions[5].separatorBefore).toBe(true);
    });

    it('Approved: Enviar a preparacion requiere canDispatchEdit (no canDispatch de solo lectura)', () => {
        expect(ids({ status: 'Approved' }, { ...ALL, canDispatchEdit: false })).toEqual(['assignSeller', 'sendWhatsApp', 'viewPdf', 'duplicate', 'cancel']);
        // Usuario solo-lectura de Despacho (can_view sin can_edit): no ve "Empezar a preparar"
        expect(ids({ status: 'Approved' }, { ...ALL, canDispatch: true, canDispatchEdit: false })).not.toContain('startPreparation');
        // can_edit sin can_view no abre la puerta de lectura, pero el gate de la accion es canDispatchEdit
        expect(ids({ status: 'Approved' }, { ...ALL, canDispatch: false, canDispatchEdit: true })).toContain('startPreparation');
    });

    it('In Preparation: Ver en Despacho primero, Asignar vendedor, PDF, WhatsApp | Cancelar', () => {
        const actions = getOrderRowActions({ status: 'In Preparation' }, ALL);
        expect(actions.map((a) => a.id)).toEqual(['viewDispatch', 'assignSeller', 'viewPdf', 'sendWhatsApp', 'cancel']);
        expect(actions.map((a) => a.id)).not.toContain('completeDelivery');
    });

    it('In Preparation sin canDispatch no ofrece Ver en Despacho; viewDispatch sigue en canDispatch (vista)', () => {
        expect(ids({ status: 'In Preparation' }, { ...ALL, canDispatch: false })).toEqual(['assignSeller', 'viewPdf', 'sendWhatsApp', 'cancel']);
        expect(ids({ status: 'In Preparation' }, { ...ALL, canDispatchEdit: false })).toContain('viewDispatch');
    });

    it('Delivered: PDF, WhatsApp, Duplicar (sin acciones destructivas)', () => {
        expect(ids({ status: 'Delivered' }, ALL)).toEqual(['viewPdf', 'sendWhatsApp', 'duplicate']);
    });

    it('Cancelled: PDF, Duplicar', () => {
        expect(ids({ status: 'Cancelled' }, ALL)).toEqual(['viewPdf', 'duplicate']);
    });

    it('nunca ofrece editar cantidades', () => {
        const statuses = ['Draft', 'Pending', 'Approved', 'In Preparation', 'Delivered', 'Cancelled'];
        const all = statuses.flatMap((status) => ids({ status, origin: 'web' }, ALL));
        expect(all.length).toBeGreaterThan(10);
        expect(all.some((id) => /edit/i.test(id))).toBe(false);
    });

    it('Asignar vendedor (icono user): solo Pending/Approved/In Preparation y solo con canApprove', () => {
        for (const status of ['Pending', 'Approved', 'In Preparation']) {
            const a = getOrderRowActions({ status, origin: 'web' }, ALL).find((x) => x.id === 'assignSeller');
            expect(a?.icon).toBe('user');
            expect(a?.labelKey).toBe('orders.list.actions.assignSeller');
            expect(a?.tone).toBe('default');
            expect(ids({ status, origin: 'web' }, NONE)).not.toContain('assignSeller');
            expect(ids({ status, origin: 'web' }, { ...ALL, canCancel: false, canDispatch: false, canDispatchEdit: false })).toContain('assignSeller');
        }
        for (const status of ['Draft', 'Delivered', 'Cancelled']) {
            expect(ids({ status, origin: 'web' }, ALL)).not.toContain('assignSeller');
        }
    });

    it('la unica accion con separador es la destructiva y va al final', () => {
        for (const status of ['Pending', 'Draft', 'Approved', 'In Preparation']) {
            const actions = getOrderRowActions({ status, origin: 'web' }, ALL);
            const idx = actions.findIndex((a) => a.separatorBefore);
            expect(idx).toBe(actions.length - 1);
            expect(actions[idx].tone).toBe('destructive');
        }
    });

    it('toda accion trae labelKey y icon', () => {
        const actions = getOrderRowActions({ status: 'Approved' }, ALL);
        expect(actions.length).toBe(6);
        for (const a of actions) {
            expect(a.labelKey).toMatch(/^orders\.list\.actions\./);
            expect(a.icon).toBeTruthy();
        }
    });
});
