import { useEffect, useState } from 'react';
import { useAuthStore } from '../store/authStore';
import { permissionService } from '../services/permissionService';
import { Logger } from '../utils/logger';

export interface OrderApprovalAccess {
    /** `pedidos.can_approve` (admin y supervisor por seed). false mientras carga o si falla. */
    canApprove: boolean;
    /** `despacho.can_view`: habilita "Ver en Despacho" en el menu de la lista de pedidos. */
    canDispatch: boolean;
    /** `despacho.can_edit`: Empezar a preparar / Confirmar entrega (gate del servidor en R3b). */
    canDispatchEdit: boolean;
    /** `despacho.can_delete`: Cancelar desde Despacho. */
    canDispatchCancel: boolean;
    /** true hasta resolver el permiso (para no redirigir antes de saberlo). */
    isLoading: boolean;
}

const NO_ACCESS = { canApprove: false, canDispatch: false, canDispatchEdit: false, canDispatchCancel: false };

export function useOrderApproval(): OrderApprovalAccess {
    const { profile } = useAuthStore();
    const [state, setState] = useState<OrderApprovalAccess>({ ...NO_ACCESS, isLoading: true });

    useEffect(() => {
        let cancelled = false;
        if (!profile?.id || !profile?.tenant_id) return;
        permissionService
            .getMyPermissions(profile.tenant_id, profile.roles || (profile.role ? [profile.role] : []))
            .then(perms => {
                if (cancelled) return;
                setState({
                    canApprove: perms.find(p => p.resource === 'pedidos')?.can_approve === true,
                    canDispatch: perms.find(p => p.resource === 'despacho')?.can_view === true,
                    canDispatchEdit: perms.find(p => p.resource === 'despacho')?.can_edit === true,
                    canDispatchCancel: perms.find(p => p.resource === 'despacho')?.can_delete === true,
                    isLoading: false,
                });
            })
            .catch(error => {
                Logger.error('Error al cargar permiso pedidos.can_approve', { tenantId: profile.tenant_id }, error);
                if (!cancelled) setState({ ...NO_ACCESS, isLoading: false });
            });
        return () => { cancelled = true; };
    }, [profile?.id, profile?.tenant_id, JSON.stringify(profile?.roles), profile?.role]);

    // Sin perfil cargado aun se espera (isLoading); con perfil sin tenant no hay permiso que consultar.
    if (!profile) return { ...NO_ACCESS, isLoading: true };
    if (!profile.id || !profile.tenant_id) return { ...NO_ACCESS, isLoading: false };
    return state;
}

export function useCanApproveOrders(): boolean {
    return useOrderApproval().canApprove;
}
