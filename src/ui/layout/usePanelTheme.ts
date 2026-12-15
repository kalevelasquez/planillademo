import { useEffect } from 'react';

const PANEL_CLASS = 'theme-panel';

/**
 * Aplica el tema del panel admin poniendo `theme-panel` en `<html>` mientras el layout esta
 * montado. Va en el elemento raiz (no en un div del layout) para que los portales
 * (modales, toasts, dropdowns en document.body) hereden los tokens. Tienda y auth no montan
 * MainLayout, asi que conservan su look.
 */
export function usePanelTheme(): void {
    useEffect(() => {
        const root = document.documentElement;
        root.classList.add(PANEL_CLASS);
        return () => root.classList.remove(PANEL_CLASS);
    }, []);
}
