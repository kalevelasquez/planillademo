/**
 * Marca del panel: "T" sobre cuadro lime + "Teknergy" en la fuente display.
 * El lime es solo relleno (con texto oscuro encima), nunca color de texto.
 */
export const BrandMark = () => (
    <div className="flex items-center gap-sm">
        <span
            aria-hidden="true"
            className="w-9 h-9 rounded-lg bg-accent-lime text-sidebar flex items-center justify-center font-display font-black text-xl leading-none"
        >
            T
        </span>
        <span className="font-display font-bold text-xl text-white tracking-tight">Teknergy</span>
    </div>
);
