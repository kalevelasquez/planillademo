export interface TitleLeaf {
    path: string;
    label: string;
}

/** Titulo del Navbar segun la ruta. Los labels de navegacion ya vienen traducidos. */
export function resolveViewTitle(pathname: string, leaves: TitleLeaf[]): string {
    const activeLeaf = leaves.find((leaf) => pathname === leaf.path);
    if (activeLeaf) return activeLeaf.label;
    if (pathname === '/perfil') return 'Mi Perfil';
    if (pathname === '/catalogo') return 'Catálogo Rápido';
    if (pathname === '/pedidos/web') return 'Pedidos web';
    if (pathname.startsWith('/pedidos/')) return 'Detalle de Pedido';
    return '';
}
