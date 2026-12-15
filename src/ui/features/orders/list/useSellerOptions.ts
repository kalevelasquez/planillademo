import { useEffect, useState } from 'react';
import { userService } from '../../../../services/userService';

export interface SellerOption {
    id: string;
    name: string;
}

/** Opciones del filtro Vendedor: usuarios activos del tenant. Ante error devuelve lista vacia. */
export function useSellerOptions(tenantId: string) {
    const [sellers, setSellers] = useState<SellerOption[]>([]);

    useEffect(() => {
        if (!tenantId) return;
        let cancelled = false;
        userService.getUsers(tenantId)
            .then(({ data }) => {
                if (cancelled) return;
                setSellers(data.filter(u => u.is_active).map(u => ({ id: u.id, name: u.full_name })));
            })
            .catch(() => { /* filtro sin opciones */ });
        return () => { cancelled = true; };
    }, [tenantId]);

    return { sellers };
}
