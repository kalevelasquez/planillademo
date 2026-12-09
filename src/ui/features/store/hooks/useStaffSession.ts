import { useEffect, useState } from 'react';
import { supabase } from '../../../../config/supabaseClient';

const normalizeEmail = (email: string | null | undefined): string => (email ?? '').trim().toLowerCase();

/**
 * Correo (normalizado) de la sesion del cliente ADMIN en este navegador, o `null` si no hay.
 * Solo lee la sesion local: NO ejecuta el bootstrap admin. Cualquier fallo => `null`.
 */
export function useStaffEmail(): string | null {
    const [email, setEmail] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        supabase.auth
            .getSession()
            .then(({ data }) => {
                if (cancelled) return;
                const session = data?.session;
                setEmail(session ? normalizeEmail(session.user?.email) || '' : null);
            })
            .catch(() => {
                if (!cancelled) setEmail(null);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    return email;
}

/**
 * `true` si el navegador tiene una sesion del cliente ADMIN (personal interno). Se usa para
 * ofrecer el acceso "Ir al panel" en el shell publico. Cualquier fallo => `false`.
 */
export function useStaffSession(): boolean {
    return useStaffEmail() !== null;
}

/**
 * `true` si `email` es el de la cuenta de empleado con sesion en este navegador. Las cuentas
 * internas no pueden comprar (42501 en el servidor): la tienda avisa antes en vez de fallar
 * en silencio. Sin sesion de empleado nunca bloquea (no revela que correos existen).
 */
export function isStaffEmail(email: string | null | undefined, staffEmail: string | null): boolean {
    if (!staffEmail) return false;
    return normalizeEmail(email) === staffEmail;
}
