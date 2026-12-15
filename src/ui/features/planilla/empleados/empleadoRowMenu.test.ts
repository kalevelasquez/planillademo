import { describe, it, expect } from 'vitest';
import { buildEmpleadoMenuItems, esRolOperativo } from './empleadoRowMenu';
import { INCIDENCIA_TIPOS, INCIDENCIA_ANTICIPO_ID } from './incidenciaTipos';
import { mockT } from '../../dispatch/dispatchTestUtils';

const build = (o: { estado?: 'activo' | 'inactivo' | 'liquidado'; canEdit: boolean; esOperativo: boolean }) =>
    buildEmpleadoMenuItems({ empleado: { estado: o.estado ?? 'activo' }, canEdit: o.canEdit, esOperativo: o.esOperativo, t: mockT });

const byId = (items: ReturnType<typeof build>, id: string) => items.find((i) => i.id === id)!;

describe('esRolOperativo (espejo de los guards de ruta)', () => {
    it('admin y preparador_planilla son operativos', () => {
        expect(esRolOperativo(['admin'])).toBe(true);
        expect(esRolOperativo(['preparador_planilla'])).toBe(true);
        expect(esRolOperativo(['vendedor', 'preparador_planilla'])).toBe(true);
    });
    it('aprobador, otros roles y sin roles no lo son', () => {
        expect(esRolOperativo(['aprobador_planilla'])).toBe(false);
        expect(esRolOperativo(['vendedor'])).toBe(false);
        expect(esRolOperativo([])).toBe(false);
    });
});

describe('buildEmpleadoMenuItems', () => {
    it('admin con empleado activo: las 5 acciones en orden y todas habilitadas', () => {
        const items = build({ canEdit: true, esOperativo: true });
        expect(items.map((i) => i.id)).toEqual(['perfil', 'incidencia', 'anticipo', 'editar', 'baja']);
        expect(items.every((i) => !i.disabled)).toBe(true);
    });

    it('Dar de baja es destructiva, va despues de un separador y es la unica', () => {
        const items = build({ canEdit: true, esOperativo: true });
        const baja = byId(items, 'baja');
        expect(baja.tone).toBe('destructive');
        expect(baja.separatorBefore).toBe(true);
        expect(items.filter((i) => i.tone === 'destructive')).toHaveLength(1);
        expect(items.filter((i) => i.separatorBefore)).toHaveLength(1);
    });

    it('aprobador (solo lectura): solo Ver perfil habilitado; el resto trae motivo', () => {
        const items = build({ canEdit: false, esOperativo: false });
        expect(items.filter((i) => !i.disabled).map((i) => i.id)).toEqual(['perfil']);
        for (const id of ['incidencia', 'anticipo', 'editar', 'baja']) {
            expect(byId(items, id).disabled).toBe(true);
            expect(byId(items, id).disabledReason).toBeTruthy();
        }
        expect(byId(items, 'incidencia').disabledReason).toBe('empleados.lista.menu.reason_rol');
        expect(byId(items, 'editar').disabledReason).toBe('empleados.lista.menu.reason_sin_permiso');
    });

    it('preparador sin can_edit: incidencia y anticipo si; editar y baja no', () => {
        const items = build({ canEdit: false, esOperativo: true });
        expect(items.filter((i) => !i.disabled).map((i) => i.id)).toEqual(['perfil', 'incidencia', 'anticipo']);
    });

    it('con can_edit pero sin rol operativo: editar y baja si; incidencia y anticipo no', () => {
        const items = build({ canEdit: true, esOperativo: false });
        expect(items.filter((i) => !i.disabled).map((i) => i.id)).toEqual(['perfil', 'editar', 'baja']);
    });

    it('empleado inactivo: no se registra anticipo ni se da de baja (motivo: no esta activo); incidencia y editar siguen', () => {
        const items = build({ estado: 'inactivo', canEdit: true, esOperativo: true });
        expect(byId(items, 'anticipo').disabled).toBe(true);
        expect(byId(items, 'anticipo').disabledReason).toBe('empleados.lista.menu.reason_no_activo');
        expect(byId(items, 'baja').disabled).toBe(true);
        expect(byId(items, 'baja').disabledReason).toBe('empleados.lista.menu.reason_no_activo');
        expect(byId(items, 'incidencia').disabled).toBeFalsy();
        expect(byId(items, 'editar').disabled).toBeFalsy();
    });

    it('empleado liquidado se comporta como inactivo', () => {
        const items = build({ estado: 'liquidado', canEdit: true, esOperativo: true });
        expect(byId(items, 'anticipo').disabled).toBe(true);
        expect(byId(items, 'baja').disabled).toBe(true);
    });

    it('sin rol operativo, el motivo del anticipo es el rol aunque ademas este inactivo', () => {
        const items = build({ estado: 'inactivo', canEdit: false, esOperativo: false });
        expect(byId(items, 'anticipo').disabledReason).toBe('empleados.lista.menu.reason_rol');
        expect(byId(items, 'baja').disabledReason).toBe('empleados.lista.menu.reason_sin_permiso');
    });

    it('los textos salen de las claves de i18n', () => {
        const items = build({ canEdit: true, esOperativo: true });
        expect(byId(items, 'perfil').label).toBe('empleados.lista.menu.ver_perfil');
        expect(byId(items, 'baja').label).toBe('empleados.lista.menu.dar_de_baja');
    });
});

describe('INCIDENCIA_TIPOS', () => {
    it('son los 9 tipos con ruta propia y etiqueta del menu lateral', () => {
        expect(INCIDENCIA_TIPOS).toHaveLength(9);
        expect(new Set(INCIDENCIA_TIPOS.map((x) => x.id)).size).toBe(9);
        expect(INCIDENCIA_TIPOS.find((x) => x.id === 'horas-extras')).toMatchObject({
            path: '/planilla/horas-extras', labelKey: 'shell.nav.horas-extras',
        });
        expect(INCIDENCIA_TIPOS.find((x) => x.id === 'permisos-empleados')).toMatchObject({
            path: '/planilla/permisos-empleados', labelKey: 'shell.nav.permisos-empleados',
        });
        expect(INCIDENCIA_TIPOS.every((x) => x.path === `/planilla/${x.id}`)).toBe(true);
    });

    it('Anticipo es el tipo que abre el modal', () => {
        expect(INCIDENCIA_TIPOS.some((x) => x.id === INCIDENCIA_ANTICIPO_ID)).toBe(true);
        expect(INCIDENCIA_ANTICIPO_ID).toBe('anticipos');
    });
});
