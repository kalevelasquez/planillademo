import { useEffect, useState } from 'react';
import { getMyAccount, type StoreAccount } from '../../../../services/storeService';

/** Datos de contacto/entrega del cliente. Un fallo no es fatal: devuelve `null` (la UI omite el bloque). */
/** `enabled=false` evita la llamada (p. ej. un invitado sin sesion): devuelve `null`. */
export function useMyAccount(enabled = true): StoreAccount | null {
    const [account, setAccount] = useState<StoreAccount | null>(null);

    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        getMyAccount()
            .then((a) => {
                if (!cancelled) setAccount(a);
            })
            .catch(() => {
                if (!cancelled) setAccount(null);
            });
        return () => {
            cancelled = true;
        };
    }, [enabled]);

    return account;
}
