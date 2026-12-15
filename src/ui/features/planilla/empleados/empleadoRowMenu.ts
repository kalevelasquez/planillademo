import type { MenuItem } from '../../../components/RowActionsMenu';
import type { Empleado } from '../../../../services/planillaEmpleadosService';
import { ROLES } from '../../../../config/constants';

export type EmpleadoMenuAction = 'perfil' | 'incidencia' | 'anticipo' | 'editar' | 'baja';

/** Roles que operan incidencias (espejo de los guards de ruta de los modulos): admin y preparador de planilla. */
export function esRolOperativo(roles: readonly string[]): boolean {
    return roles.includes(ROLES.ADMIN) || roles.includes(ROLES.PREPARADOR_PLANILLA);
}

interface Params {
    empleado: Pick<Empleado, 'estado'>;
    /** `can_edit` de `planilla_empleados`. */
    canEdit: boolean;
    esOperativo: boolean;
    t: (key: string) => string;
}

/**
 * Items del menu "..." de una fila (R7a, D7). Pura. Un item deshabilitado siempre trae `disabledReason`.
 * Anticipo y Dar de baja solo aplican a empleados `activo` (D11).
 */
export function buildEmpleadoMenuItems({ empleado, canEdit, esOperativo, t }: Params): MenuItem[] {
    const activo = empleado.estado === 'activo';
    const k = (key: string) => t(`empleados.lista.menu.${key}`);

    const gate = (enabled: boolean, reasonKey: string): Pick<MenuItem, 'disabled' | 'disabledReason'> =>
        enabled ? {} : { disabled: true, disabledReason: k(reasonKey) };

    const anticipo = !esOperativo ? gate(false, 'reason_rol') : gate(activo, 'reason_no_activo');
    const baja = !canEdit ? gate(false, 'reason_sin_permiso') : gate(activo, 'reason_no_activo');

    return [
        { id: 'perfil', label: k('ver_perfil') },
        { id: 'incidencia', label: k('registrar_incidencia'), ...gate(esOperativo, 'reason_rol') },
        { id: 'anticipo', label: k('registrar_anticipo'), ...anticipo },
        { id: 'editar', label: k('editar_datos'), ...gate(canEdit, 'reason_sin_permiso') },
        { id: 'baja', label: k('dar_de_baja'), tone: 'destructive', separatorBefore: true, ...baja },
    ];
}
