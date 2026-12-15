import { useEffect, useState } from 'react';
import { userService } from '../../../services/userService';
import { isDispatcherCandidate } from './dispatcherCandidates';

export interface DispatcherOption {
    id: string;
    name: string;
}

/**
 * Opciones del filtro Despachador: usuarios (user_profiles) activos con despachador/admin/supervisor,
 * NO la tabla `dispatchers` (contactos de WhatsApp). Ante error o sin tenant, lista vacia.
 */
export function useDispatcherOptions(tenantId: string) {
    const [options, setOptions] = useState<DispatcherOption[]>([]);

    useEffect(() => {
        if (!tenantId) return;
        let cancelled = false;
        userService.getUsers(tenantId)
            .then(({ data }) => {
                if (cancelled) return;
                setOptions(data.filter(isDispatcherCandidate).map(u => ({ id: u.id, name: u.full_name })));
            })
            .catch(() => { /* filtro sin opciones */ });
        return () => { cancelled = true; };
    }, [tenantId]);

    return { options };
}
