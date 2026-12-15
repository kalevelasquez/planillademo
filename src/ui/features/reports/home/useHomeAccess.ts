import { useCallback, useEffect, useMemo, useState } from 'react';
import { permissionService, type Permission } from '../../../../services/permissionService';

/** Que bloques del Inicio puede ver el usuario (matriz I1). */
export interface HomeAccess {
    /** Por aprobar: `pedidos.can_approve`. */
    approveOrders: boolean;
    /** Por preparar: `despacho.can_view`. */
    dispatch: boolean;
    /** Stock bajo y Vender primero: `inventario.can_view`. */
    inventory: boolean;
    /** Ventas y Ultimos pedidos: `pedidos.can_view`. */
    orders: boolean;
}

const NONE: HomeAccess = { approveOrders: false, dispatch: false, inventory: false, orders: false };

const toAccess = (perms: Permission[]): HomeAccess => {
    const of = (resource: string) => perms.find(p => p.resource === resource);
    return {
        approveOrders: of('pedidos')?.can_approve === true,
        dispatch: of('despacho')?.can_view === true,
        inventory: of('inventario')?.can_view === true,
        orders: of('pedidos')?.can_view === true,
    };
};

interface Settled {
    key: string;
    access: HomeAccess;
    error: unknown;
}

/**
 * Lee `getMyPermissions` UNA vez por (tenant, roles) y deriva el acceso a cada bloque. Mientras carga o si
 * falla, todo es `false` (los bloques no se montan, asi que no consultan nada); `isReady` marca el fin.
 */
export function useHomeAccess({ tenantId, roles }: { tenantId: string; roles: string[] }): { access: HomeAccess; isReady: boolean; error: unknown; retry: () => void } {
    const rolesKey = roles.join('|');
    const [attempt, setAttempt] = useState(0);
    const key = `${tenantId}::${rolesKey}::${attempt}`;
    const [settled, setSettled] = useState<Settled | null>(null);
    const retry = useCallback(() => setAttempt(a => a + 1), []);
    // Sin tenant o sin roles no hay nada que consultar: se asienta de inmediato sin acceso (nunca skeleton infinito).
    const hasIdentity = Boolean(tenantId) && Boolean(rolesKey);

    useEffect(() => {
        if (!hasIdentity) return;
        let cancelled = false;
        permissionService.getMyPermissions(tenantId, rolesKey.split('|')).then(
            perms => { if (!cancelled) setSettled({ key, access: toAccess(perms), error: null }); },
            (error: unknown) => { if (!cancelled) setSettled({ key, access: NONE, error }); },
        );
        return () => { cancelled = true; };
    }, [tenantId, rolesKey, key, hasIdentity]);

    return useMemo(() => {
        if (!hasIdentity) return { access: NONE, isReady: true, error: null, retry };
        const current = settled?.key === key ? settled : null;
        return { access: current?.access ?? NONE, isReady: current !== null, error: current?.error ?? null, retry };
    }, [settled, key, hasIdentity, retry]);
}
