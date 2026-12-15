import { useEffect, useState } from 'react';
import { userService } from '../../../../services/userService';
import { isAssignableSeller } from './assignSeller';

export interface SellerOption {
    id: string;
    name: string;
}

/**
 * `sellers`: usuarios activos del tenant (filtro Vendedor). `assignableSellers`: subconjunto que puede
 * recibir pedidos (admin/supervisor/vendedor, R2b). Una sola consulta. Ante error, listas vacias.
 */
export function useSellerOptions(tenantId: string) {
    const [sellers, setSellers] = useState<SellerOption[]>([]);
    const [assignableSellers, setAssignableSellers] = useState<SellerOption[]>([]);

    useEffect(() => {
        if (!tenantId) return;
        let cancelled = false;
        userService.getUsers(tenantId)
            .then(({ data }) => {
                if (cancelled) return;
                const toOption = (u: { id: string; full_name: string }): SellerOption => ({ id: u.id, name: u.full_name });
                setSellers(data.filter(u => u.is_active).map(toOption));
                setAssignableSellers(data.filter(isAssignableSeller).map(toOption));
            })
            .catch(() => { /* filtro sin opciones */ });
        return () => { cancelled = true; };
    }, [tenantId]);

    return { sellers, assignableSellers };
}
