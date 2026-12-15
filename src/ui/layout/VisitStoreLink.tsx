import { useTranslation } from 'react-i18next';
import Store from 'lucide-react/dist/esm/icons/store';
import ExternalLink from 'lucide-react/dist/esm/icons/external-link';
import { ROUTES } from '../../config/storePaths';

interface VisitStoreLinkProps {
    /** Se llama al hacer click (p. ej. para cerrar el drawer movil). */
    onNavigate?: () => void;
    /** `sidebar`: colores para el fondo oscuro del sidebar/drawer del panel. */
    variant?: 'default' | 'sidebar';
}

const BASE = 'flex items-center gap-md px-lg py-md mx-sm transition-colors text-left font-sans font-medium border-l-4 border-transparent';
const VARIANTS = {
    default: 'rounded-r-md hover:bg-surface text-text-secondary',
    sidebar: 'rounded-lg hover:bg-white/10 text-sidebar-fg/80 hover:text-white',
} as const;

/**
 * Acceso del panel a la tienda publica. Abre en pestaña nueva para no perder el trabajo en el panel;
 * es un `<a>` y no un `NavLink` porque sale del shell administrativo.
 */
export const VisitStoreLink = ({ onNavigate, variant = 'default' }: VisitStoreLinkProps) => {
    const { t } = useTranslation();
    return (
        <a
            href={ROUTES.LANDING}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onNavigate}
            className={`${BASE} ${VARIANTS[variant]}`}
        >
            <Store size={20} aria-hidden="true" />
            <span className="text-body flex-1">{t('common.visitStore')}</span>
            <ExternalLink size={14} className="shrink-0 opacity-60" aria-hidden="true" />
        </a>
    );
};
