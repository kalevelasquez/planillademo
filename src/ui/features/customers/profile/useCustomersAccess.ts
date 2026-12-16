import { useEffect, useMemo, useState } from 'react';
import { permissionService } from '../../../../services/permissionService';
import { useAuthStore } from '../../../../store/authStore';

const normalizeRoles = (profile: { roles?: unknown; role?: unknown } | null): string[] => {
    const raw = Array.isArray(profile?.roles) ? profile.roles : (profile?.role ? [profile.role] : []);
    return Array.from(new Set(raw.map(r => String(r).toLowerCase().trim())));
};

interface Settled {
    key: string;
    canView: boolean;
}

/**
 * Acceso al perfil del cliente (D4): `clientes.can_view`. Lee `getMyPermissions` UNA vez por (tenant, roles).
 * Distingue "cargando" (`isReady: false`) de "denegado" (`canView: false, isReady: true`), que `usePermission` no
 * puede. Un error al leer permisos cuenta como denegado: la vista muestra "no encontrado" en vez de cargar sin fin.
 */
export function useCustomersAccess(): { canView: boolean; isReady: boolean } {
    const { profile } = useAuthStore();
    const tenantId = profile?.tenant_id ?? '';
    const rolesKey = normalizeRoles(profile).join('|');
    const key = `${tenantId}::${rolesKey}`;
    const hasIdentity = Boolean(tenantId) && Boolean(rolesKey);
    const [settled, setSettled] = useState<Settled | null>(null);

    useEffect(() => {
        if (!hasIdentity) return;
        let cancelled = false;
        permissionService.getMyPermissions(tenantId, rolesKey.split('|')).then(
            perms => { if (!cancelled) setSettled({ key, canView: perms.find(p => p.resource === 'clientes')?.can_view === true }); },
            () => { if (!cancelled) setSettled({ key, canView: false }); },
        );
        return () => { cancelled = true; };
    }, [tenantId, rolesKey, key, hasIdentity]);

    return useMemo(() => {
        if (!hasIdentity) return { canView: false, isReady: true };
        const current = settled?.key === key ? settled : null;
        return { canView: current?.canView ?? false, isReady: current !== null };
    }, [settled, key, hasIdentity]);
}
