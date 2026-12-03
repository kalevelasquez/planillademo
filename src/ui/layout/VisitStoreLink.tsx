import { useTranslation } from 'react-i18next';
import Store from 'lucide-react/dist/esm/icons/store';
import ExternalLink from 'lucide-react/dist/esm/icons/external-link';
import { ROUTES } from '../../config/storePaths';

interface VisitStoreLinkProps {
    /** Se llama al hacer click (p. ej. para cerrar el drawer movil). */
    onNavigate?: () => void;
}

/**
 * Acceso del panel a la tienda publica. Abre en pestaña nueva para no perder el trabajo en el panel;
 * es un `<a>` y no un `NavLink` porque sale del shell administrativo.
 */
export const VisitStoreLink = ({ onNavigate }: VisitStoreLinkProps) => {
    const { t } = useTranslation();
    return (
        <a
            href={ROUTES.LANDING}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onNavigate}
            className="flex items-center gap-md px-lg py-md mx-sm rounded-r-md transition-colors text-left font-sans font-medium hover:bg-surface text-text-secondary border-l-4 border-transparent"
        >
            <Store size={20} aria-hidden="true" />
            <span className="text-body flex-1">{t('common.visitStore')}</span>
            <ExternalLink size={14} className="shrink-0 opacity-60" aria-hidden="true" />
        </a>
    );
};
