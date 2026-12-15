import { ROLES } from '../../../config/constants';
import { getUserRoles } from '../../../utils/permissionUtils';

const DISPATCHER_ROLES: readonly string[] = [ROLES.DESPACHADOR, ROLES.ADMIN, ROLES.SUPERVISOR];

/**
 * Quien puede figurar como despachador (`orders.handled_by` -> user_profiles): usuario activo con
 * despachador, admin o supervisor en CUALQUIERA de sus roles. NO usa la tabla `dispatchers`
 * (esa son los contactos de WhatsApp).
 */
export const isDispatcherCandidate = (user: { is_active: boolean; role: string[] }): boolean =>
    user.is_active && getUserRoles({ role: user.role }).some(r => DISPATCHER_ROLES.includes(r));
