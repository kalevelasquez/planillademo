import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import ChevronDown from 'lucide-react/dist/esm/icons/chevron-down';
import { NAV_ICONS } from './navIcons';
import { formatBadgeCount, resolveActiveNav, type NavBadgeKey, type NavItem, type NavSection } from './navSections';

export type NavBadgeCounts = Partial<Record<NavBadgeKey, number>>;

interface SidebarNavProps {
    sections: readonly NavSection[];
    badges: NavBadgeCounts;
    /** Se llama al clicar un link (p. ej. cerrar el drawer movil). */
    onNavigate?: () => void;
}

const ROW_BASE =
    'flex items-center gap-md px-md py-sm rounded-lg transition-colors font-sans font-medium text-body focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-lime';
const ROW_IDLE = 'text-sidebar-fg/80 hover:bg-white/10 hover:text-white';
// Lime solo como relleno; el texto encima es el verde oscuro del sidebar.
const ROW_ACTIVE = 'bg-accent-lime text-sidebar font-semibold';

/**
 * Navegacion del panel (presentacional). El estado de expansion es
 * `manual.get(id) ?? trail.includes(id)`: el Map solo cambia en onClick, la ruta activa
 * abre sus ancestros sin efectos ni setState derivado.
 */
export const SidebarNav = ({ sections, badges, onNavigate }: SidebarNavProps) => {
    const { t } = useTranslation();
    const { pathname } = useLocation();
    const [manual, setManual] = useState<ReadonlyMap<string, boolean>>(() => new Map());

    const tr = (key: string) => String(t(key as never));
    const trail = resolveActiveNav(sections, pathname);
    const activeId = trail[trail.length - 1];

    const isExpanded = (id: string) => manual.get(id) ?? trail.includes(id);
    const toggle = (id: string) =>
        setManual(prev => new Map(prev).set(id, !(prev.get(id) ?? trail.includes(id))));

    const renderBadge = (item: NavItem) => {
        const label = item.badge ? formatBadgeCount(badges[item.badge]) : null;
        if (!label) return null;
        return (
            <span
                data-testid="nav-badge"
                className="ml-auto min-w-5 h-5 px-1.5 rounded-pill bg-accent-lime text-sidebar text-[11px] font-bold leading-5 text-center"
            >
                {label}
            </span>
        );
    };

    const renderItem = (item: NavItem, depth: number) => {
        const Icon = NAV_ICONS[item.icon];
        const label = tr(item.labelKey);
        const active = item.id === activeId;
        const inTrail = trail.includes(item.id);
        const iconSize = depth === 0 ? 20 : 18;
        const rowClass = `${ROW_BASE} ${active ? ROW_ACTIVE : inTrail ? 'text-white' : ROW_IDLE}`;
        const content = (
            <>
                <Icon size={iconSize} className="shrink-0" />
                <span className={depth === 0 ? 'text-body' : 'text-caption'}>{label}</span>
                {renderBadge(item)}
            </>
        );

        if (!item.children) {
            return (
                <Link
                    key={item.id}
                    to={item.path!}
                    onClick={onNavigate}
                    aria-current={active ? 'page' : undefined}
                    className={rowClass}
                >
                    {content}
                </Link>
            );
        }

        const expanded = isExpanded(item.id);
        const chevron = (
            <ChevronDown size={16} aria-hidden="true" className={`shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        );

        return (
            <div key={item.id}>
                {item.path ? (
                    <div className="flex items-stretch gap-xs">
                        <Link
                            to={item.path}
                            onClick={onNavigate}
                            aria-current={active ? 'page' : undefined}
                            className={`${rowClass} flex-1 min-w-0`}
                        >
                            {content}
                        </Link>
                        <button
                            type="button"
                            aria-label={label}
                            aria-expanded={expanded}
                            onClick={() => toggle(item.id)}
                            className={`${ROW_BASE} ${ROW_IDLE} px-sm`}
                        >
                            {chevron}
                        </button>
                    </div>
                ) : (
                    <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => toggle(item.id)}
                        className={`${rowClass} w-full text-left`}
                    >
                        {content}
                        <span className="ml-auto">{chevron}</span>
                    </button>
                )}
                {expanded && (
                    <div className="flex flex-col gap-xs mt-xs ml-lg pl-sm border-l border-white/15">
                        {item.children.map(child => renderItem(child, depth + 1))}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="flex flex-col gap-lg">
            {sections.map(section => (
                <div key={section.id} className="flex flex-col gap-xs">
                    {section.titleKey && (
                        <h3 className="px-md mb-xs text-[11px] font-semibold uppercase tracking-[0.12em] text-sidebar-fg/60">
                            {tr(section.titleKey)}
                        </h3>
                    )}
                    {section.items.map(item => renderItem(item, 0))}
                </div>
            ))}
        </div>
    );
};
