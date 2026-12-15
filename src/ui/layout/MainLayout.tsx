import React, { useEffect, useState } from 'react';
import { Link, useLocation, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Menu from 'lucide-react/dist/esm/icons/menu';
import X from 'lucide-react/dist/esm/icons/x';
import { VisitStoreLink } from './VisitStoreLink';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Logger } from '../../utils/logger';
import { useAuthStore } from '../../store/authStore';
import { Navbar } from './Navbar';
import { BrandMark } from './BrandMark';
import { SidebarNav } from './SidebarNav';
import { NAV_ICONS } from './navIcons';
import { usePanelTheme } from './usePanelTheme';
import { resolveViewTitle } from './viewTitle';
import {
    buildNavSections,
    flattenNavItems,
    formatBadgeCount,
    resolveActiveNav,
    splitForMobile,
} from './navSections';
import { useNavBadges } from '../../hooks/useNavBadges';
import { permissionService, type Permission } from '../../services/permissionService';

interface MainLayoutProps {
    children?: React.ReactNode;
}

/**
 * Shell del panel (container): carga permisos, arma el modelo de navegacion (puro) y delega
 * el render en SidebarNav/Navbar. El tema del panel (`theme-panel` en <html>) vive mientras
 * este layout esta montado; tienda y auth no lo montan y conservan su look.
 */
export const MainLayout: React.FC<MainLayoutProps> = ({ children }) => {
    usePanelTheme();
    const { t } = useTranslation();
    const { profile } = useAuthStore();
    const { pathname } = useLocation();
    const [isDrawerOpen, setIsDrawerOpen] = useState(false);

    // El Guardián de Actividad y Sincronización Realtime se ha centralizado en App.tsx (US-OBS-02)
    // para evitar duplicidad de conexiones y fugas de memoria.

    // ── GESTIÓN DE PERMISOS DINÁMICOS ──────────
    const [myPermissions, setMyPermissions] = useState<Permission[]>([]);

    const userId = profile?.id;
    const tenantId = profile?.tenant_id;
    const roles = Array.isArray(profile?.roles) ? profile.roles : profile?.role ? [profile.role] : [];
    const rolesKey = roles.join(',');

    useEffect(() => {
        const fetchMyPerms = async () => {
            if (!userId || !tenantId) return;
            try {
                const perms = await permissionService.getMyPermissions(tenantId, rolesKey ? rolesKey.split(',') : []);
                setMyPermissions(perms);
            } catch (error) {
                Logger.error('Error al cargar permisos para el menú', { tenantId }, error);
            }
        };
        fetchMyPerms();
    }, [userId, tenantId, rolesKey]);

    // Modelo puro y barato (~35 items): se recalcula por render, sin memoizacion manual.
    const sections = buildNavSections(myPermissions, roles, { dev: import.meta.env.DEV });
    const { primary, drawer } = splitForMobile(sections);
    const badges = useNavBadges(myPermissions);

    const trail = resolveActiveNav(sections, pathname);
    const primaryIds = new Set(primary.map(item => item.id));
    const isDrawerSectionActive = trail.length > 0 && !primaryIds.has(trail[0]);

    // Los labels llegan ya traducidos: el titulo del Navbar sigue el idioma activo.
    const viewTitle = resolveViewTitle(
        pathname,
        flattenNavItems(sections.flatMap(s => s.items))
            .filter(item => item.path)
            .map(item => ({ path: item.path!, label: String(t(item.labelKey as never)), end: item.end })),
    );

    const closeDrawer = () => setIsDrawerOpen(false);

    return (
        <div className="min-h-screen flex bg-surface w-full max-w-[100vw] overflow-x-clip">
            {/* Sidebar (Desktop Only) */}
            <aside className="print:hidden hidden md:flex flex-col w-64 bg-sidebar text-sidebar-fg fixed inset-y-0 left-0 z-40">
                <div className="h-16 px-lg flex items-center shrink-0">
                    <BrandMark />
                </div>

                <div className="flex-1 px-sm py-md overflow-y-auto overflow-x-hidden scrollbar-thin">
                    <SidebarNav sections={sections} badges={badges} />
                </div>

                <div className="py-md border-t border-white/10 shrink-0">
                    <VisitStoreLink variant="sidebar" />
                </div>
            </aside>

            {/* Main Content Area */}
            <main className="flex-1 md:ml-64 flex flex-col min-h-screen pb-[120px] md:pb-0 animate-in fade-in duration-300 w-full min-w-0 overflow-x-clip relative">
                <Navbar title={viewTitle} />
                <div className="flex-1 w-full px-md md:px-lg lg:px-xl">
                    <ErrorBoundary>
                        {children || <Outlet />}
                    </ErrorBoundary>
                </div>
            </main>

            {/* Bottom Navigation (Mobile Only) */}
            <nav
                data-testid="bottom-nav"
                aria-label={t('shell.navLabel')}
                className="print:hidden md:hidden fixed bottom-0 left-0 right-0 bg-surface-paper border-t border-border flex justify-around shadow-modals z-40 pb-safe"
            >
                {primary.map(item => {
                    const Icon = NAV_ICONS[item.icon];
                    const active = trail.includes(item.id);
                    const count = item.badge ? formatBadgeCount(badges[item.badge]) : null;
                    return (
                        <Link
                            key={item.id}
                            to={item.path!}
                            aria-current={active ? 'page' : undefined}
                            className={`flex-1 flex flex-col items-center gap-1 py-sm px-xs transition-colors relative
                                ${active ? 'text-heading' : 'text-text-secondary hover:text-heading'}`}
                        >
                            {active && <div className="absolute top-0 w-10 h-1 bg-accent-lime rounded-b-pill"></div>}
                            <span className="relative">
                                <Icon size={22} />
                                {count && (
                                    <span className="absolute -top-1 -right-3 min-w-4 h-4 px-1 rounded-pill bg-accent-lime text-sidebar text-[10px] font-bold leading-4 text-center">
                                        {count}
                                    </span>
                                )}
                            </span>
                            <span className="text-[10px] font-medium uppercase mt-xs">{t(item.labelKey as never)}</span>
                        </Link>
                    );
                })}

                {drawer.length > 0 && (
                    <button
                        type="button"
                        onClick={() => setIsDrawerOpen(true)}
                        className={`flex-1 flex flex-col items-center gap-1 py-sm px-xs transition-colors relative
                            ${isDrawerSectionActive || isDrawerOpen ? 'text-heading' : 'text-text-secondary'}`}
                    >
                        {(isDrawerSectionActive || isDrawerOpen) && <div className="absolute top-0 w-10 h-1 bg-accent-lime rounded-b-pill"></div>}
                        <Menu size={22} />
                        <span className="text-[10px] font-medium uppercase mt-xs">{t('shell.more')}</span>
                    </button>
                )}
            </nav>

            {/* Mobile Drawer: mismo modelo que el sidebar, sin los items del bottom nav */}
            {isDrawerOpen && (
                <div className="md:hidden fixed inset-0 z-50 animate-in fade-in duration-200">
                    <div className="absolute inset-0 bg-heading/40 backdrop-blur-xs" onClick={closeDrawer} />
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('shell.drawerTitle')}
                        className="absolute inset-y-0 right-0 w-[280px] bg-sidebar text-sidebar-fg shadow-modals flex flex-col animate-in slide-in-from-right duration-300"
                    >
                        <div className="h-16 px-lg flex items-center justify-between shrink-0">
                            <BrandMark />
                            <button
                                type="button"
                                aria-label={t('shell.closeMenu')}
                                onClick={closeDrawer}
                                className="p-sm text-sidebar-fg/80 hover:text-white transition-colors"
                            >
                                <X size={20} />
                            </button>
                        </div>

                        <div className="flex-1 px-sm py-md overflow-y-auto overflow-x-hidden scrollbar-thin">
                            <SidebarNav sections={drawer} badges={badges} onNavigate={closeDrawer} />
                        </div>

                        <div className="py-md border-t border-white/10">
                            <VisitStoreLink variant="sidebar" onNavigate={closeDrawer} />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
