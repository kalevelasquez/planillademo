export interface TitleLeaf {
    path: string;
    label: string;
    /** Coincidencia exacta (no prefijo), p. ej. `/planilla`. */
    end?: boolean;
}

/** Titulo del Navbar segun la ruta. Los labels de navegacion ya vienen traducidos. */
export function resolveViewTitle(pathname: string, leaves: TitleLeaf[]): string {
    const activeLeaf = leaves.find((leaf) => pathname === leaf.path);
    if (activeLeaf) return activeLeaf.label;
    if (pathname === '/perfil') return 'Mi Perfil';
    if (pathname === '/catalogo') return 'Catálogo Rápido';
    if (pathname === '/pedidos/web') return 'Pedidos web';
    if (pathname.startsWith('/pedidos/')) return 'Detalle de Pedido';

    // Fallback: hoja con el prefijo de path mas largo (rutas anidadas / de detalle).
    let best: TitleLeaf | undefined;
    for (const leaf of leaves) {
        if (leaf.end || !pathname.startsWith(`${leaf.path}/`)) continue;
        if (!best || leaf.path.length > best.path.length) best = leaf;
    }
    return best?.label ?? '';
}
