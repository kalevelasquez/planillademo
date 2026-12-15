/** Destinos de las tarjetas y listas del Inicio (rutas existentes; sin filtros nuevos). */
export const HOME_LINKS = {
    porAprobar: '/pedidos?tab=por-aprobar',
    porPreparar: '/despacho',
    stockBajo: '/inventario',
    venderPrimero: '/inventario?orden=mas-dias',
    verPedidos: '/pedidos?tab=todos',
} as const;

export const orderDetailLink = (orderId: string): string => `/pedidos/${orderId}`;
