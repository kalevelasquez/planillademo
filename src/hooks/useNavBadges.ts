import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { useNavBadgesStore } from '../store/navBadgesStore';
import type { Permission } from '../services/permissionService';

/**
 * Badges del menu (Pedidos = Pending, Despacho = Approved + In Preparation). Los permisos los aporta el
 * llamador (MainLayout ya los carga) para no duplicar el fetch. Refresca al montar y en
 * cada cambio de ruta; los errores se degradan en el store (sin badge, sin throw).
 */
export function useNavBadges(perms: ReadonlyArray<Pick<Permission, 'resource' | 'can_view'>>) {
    const { profile } = useAuthStore();
    const { pathname } = useLocation();
    const pendingOrders = useNavBadgesStore(s => s.pendingOrders);
    const toDispatch = useNavBadgesStore(s => s.toDispatch);
    const refresh = useNavBadgesStore(s => s.refresh);

    const tenantId = profile?.tenant_id ?? '';
    const canPedidos = !!perms.find(p => p.resource === 'pedidos')?.can_view;
    const canDespacho = !!perms.find(p => p.resource === 'despacho')?.can_view;

    useEffect(() => {
        void refresh({ tenantId, canPedidos, canDespacho });
    }, [refresh, tenantId, canPedidos, canDespacho, pathname]);

    return { pendingOrders, toDispatch };
}
