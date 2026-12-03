import { useEffect, useState } from 'react';
import { getStoreWhatsapp } from '../../../../services/storeService';

/** Numero de WhatsApp de la tienda (`503XXXXXXXX`) o `null` mientras carga / si no hay (boton oculto). */
export function useStoreWhatsapp(): string | null {
    const [number, setNumber] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        getStoreWhatsapp()
            .then((n) => {
                if (!cancelled) setNumber(n);
            })
            .catch(() => {
                if (!cancelled) setNumber(null);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    return number;
}
