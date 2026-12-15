import { describe, it, expect } from 'vitest';
import {
    getDispatchActions, getPanelPrimaryAction, getPanelMenuActions,
} from './dispatchActions';

const ALL = { canDispatch: true, canCancel: true };
const ids = (actions: { id: string }[]) => actions.map(a => a.id);

describe('getDispatchActions', () => {
    it('Approved + todos los permisos: start, detalle, PDF, cancelar (destructiva al final con separador)', () => {
        const actions = getDispatchActions({ status: 'Approved' }, ALL);
        expect(ids(actions)).toEqual(['startPreparation', 'viewDetail', 'viewPdf', 'cancel']);
        expect(actions[0].tone).toBe('primary');
        expect(actions[3]).toMatchObject({ tone: 'destructive', separatorBefore: true });
        expect(actions.slice(0, 3).some(a => a.separatorBefore)).toBe(false);
    });

    it('In Preparation: confirmar entrega primero, cancelar al final', () => {
        const actions = getDispatchActions({ status: 'In Preparation' }, ALL);
        expect(ids(actions)).toEqual(['confirmDelivery', 'viewDetail', 'viewPdf', 'cancel']);
        expect(actions[0].tone).toBe('primary');
    });

    it('Delivered: solo detalle y PDF (aunque tenga todos los permisos)', () => {
        expect(ids(getDispatchActions({ status: 'Delivered' }, ALL))).toEqual(['viewDetail', 'viewPdf']);
    });

    it('otros estados (Cancelled / Pending): solo PDF', () => {
        expect(ids(getDispatchActions({ status: 'Cancelled' }, ALL))).toEqual(['viewPdf']);
        expect(ids(getDispatchActions({ status: 'Pending' }, ALL))).toEqual(['viewPdf']);
    });

    it('despachador (sin canCancel): sin cancelar, conserva start/confirm', () => {
        const perms = { canDispatch: true, canCancel: false };
        expect(ids(getDispatchActions({ status: 'Approved' }, perms))).toEqual(['startPreparation', 'viewDetail', 'viewPdf']);
        expect(ids(getDispatchActions({ status: 'In Preparation' }, perms))).toEqual(['confirmDelivery', 'viewDetail', 'viewPdf']);
    });

    it('sin canDispatch: se ocultan start/confirm, cancelar sigue segun canCancel', () => {
        const perms = { canDispatch: false, canCancel: true };
        expect(ids(getDispatchActions({ status: 'Approved' }, perms))).toEqual(['viewDetail', 'viewPdf', 'cancel']);
        expect(ids(getDispatchActions({ status: 'In Preparation' }, { canDispatch: false, canCancel: false })))
            .toEqual(['viewDetail', 'viewPdf']);
    });

    it('cada accion trae labelKey dispatch.actions.* e icono', () => {
        const actions = getDispatchActions({ status: 'Approved' }, ALL);
        expect(actions.map(a => a.labelKey)).toEqual([
            'dispatch.actions.startPreparation', 'dispatch.actions.viewDetail',
            'dispatch.actions.viewPdf', 'dispatch.actions.cancel',
        ]);
        expect(actions.every(a => typeof a.icon === 'string' && a.icon.length > 0)).toBe(true);
    });
});

describe('panel helpers', () => {
    it('primaria del panel = primera accion tone primary', () => {
        expect(getPanelPrimaryAction(getDispatchActions({ status: 'Approved' }, ALL))?.id).toBe('startPreparation');
        expect(getPanelPrimaryAction(getDispatchActions({ status: 'In Preparation' }, ALL))?.id).toBe('confirmDelivery');
    });

    it('Delivered / sin canDispatch: no hay primaria', () => {
        expect(getPanelPrimaryAction(getDispatchActions({ status: 'Delivered' }, ALL))).toBeNull();
        expect(getPanelPrimaryAction(getDispatchActions({ status: 'Approved' }, { canDispatch: false, canCancel: true }))).toBeNull();
    });

    it('menu del panel = resto sin la primaria y sin viewDetail', () => {
        const menu = getPanelMenuActions(getDispatchActions({ status: 'Approved' }, ALL));
        expect(ids(menu)).toEqual(['viewPdf', 'cancel']);
        expect(menu[1].separatorBefore).toBe(true);
    });

    it('menu del panel sin primaria: conserva PDF y cancelar, sin detalle', () => {
        const menu = getPanelMenuActions(getDispatchActions({ status: 'Approved' }, { canDispatch: false, canCancel: true }));
        expect(ids(menu)).toEqual(['viewPdf', 'cancel']);
    });

    it('si la primera del menu quedara con separador, se limpia', () => {
        const menu = getPanelMenuActions([
            { id: 'cancel', labelKey: 'k', icon: 'ban', tone: 'destructive', separatorBefore: true },
        ]);
        expect(menu).toEqual([{ id: 'cancel', labelKey: 'k', icon: 'ban', tone: 'destructive' }]);
    });
});
