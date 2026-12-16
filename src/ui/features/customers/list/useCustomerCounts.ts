import { useEffect, useRef, useState } from 'react';
import { customerService, type CustomerCounts } from '../../../../services/customerService';

interface Settled {
    hideGuests: boolean;
    counts: CustomerCounts | null;
    error: boolean;
}

/**
 * Conteos GLOBALES de los chips (ignoran busqueda y pagina). `counts` es null mientras carga, tras un error, o
 * si pertenecen a otro valor de `hideGuests` (la UI muestra "—"). Un cambio de `refreshKey` re-consulta
 * conservando el valor previo (sin parpadeo). Una guarda de secuencia descarta respuestas viejas.
 */
export function useCustomerCounts(hideGuests: boolean, refreshKey: number) {
    const [settled, setSettled] = useState<Settled | null>(null);
    const seqRef = useRef(0);

    useEffect(() => {
        const seq = ++seqRef.current;
        customerService
            .getCustomerCounts({ hideGuests })
            .then((counts) => {
                if (seq === seqRef.current) setSettled({ hideGuests, counts, error: false });
            })
            .catch(() => {
                if (seq === seqRef.current) setSettled({ hideGuests, counts: null, error: true });
            });
    }, [hideGuests, refreshKey]);

    const current = settled && settled.hideGuests === hideGuests ? settled : null;
    return {
        counts: current?.counts ?? null,
        error: current?.error ?? false,
        isLoading: current === null,
    };
}
