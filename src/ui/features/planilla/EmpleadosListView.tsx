import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { Users, Search, Plus, Loader2, Upload } from 'lucide-react';

import { useDebounce } from '../../../hooks/useDebounce';
import { usePermission } from '../../../hooks/usePermission';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { usePlanillaEmpleadosStore } from '../../../store/planillaEmpleadosStore';
import { useDepartamentosStore } from '../../../store/departamentosStore';
import { useQuincenasStore } from '../../../store/quincenasStore';
import { useAuthStore } from '../../../store/authStore';
import { encontrarQuincenaActiva } from '../../../utils/quincenaUtils';
import { SIN_DEPARTAMENTO } from '../../../utils/departamentoFiltro';
import { PAGE_SIZE } from '../../../services/planillaEmpleadosService';
import type { Empleado, EmpleadoFilters } from '../../../services/planillaEmpleadosService';

import { PageHeader } from '../../components/PageHeader';
import { Button } from '../../components/Button';
import { Pagination } from '../../components/Pagination';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { Banner } from '../../components/Banner';
import { PageLoader } from '../../components/PageLoader';
import { ImportarEmpleadosModal } from './components/ImportarEmpleadosModal';
import { AnticipoModal } from './components/AnticipoModal';
import { EmpleadosKpis } from './empleados/EmpleadosKpis';
import { EmpleadosFiltros, DEPARTAMENTO_TODOS, type EstadoFiltro } from './empleados/EmpleadosFiltros';
import { EmpleadoRow, EmpleadoCard } from './empleados/EmpleadoRowParts';
import { IncidenciaTipoPanel } from './empleados/IncidenciaTipoPanel';
import { DarDeBajaModal } from './empleados/DarDeBajaModal';
import { buildEmpleadoMenuItems, esRolOperativo, type EmpleadoMenuAction } from './empleados/empleadoRowMenu';
import { useEmpleadosResumen } from './empleados/useEmpleadosResumen';

type LooseT = (key: string, opts?: Record<string, unknown>) => string;
type Accion = { tipo: 'incidencia' | 'anticipo' | 'baja'; empleado: Empleado };

function estadoInicial(estado: EmpleadoFilters['estado']): EstadoFiltro {
    return estado ?? 'todos';
}

export const EmpleadosListView: React.FC = () => {
    const t = useTranslation().t as unknown as LooseT;
    const navigate = useNavigate();
    const permission = usePermission('planilla_empleados');
    const isDesktop = useMediaQuery('(min-width: 1024px)');

    const {
        empleados, isLoading, error, hasMore, page, totalCount, totalPages,
        storedSearchQuery, storedFilters, fetchEmpleados, fetchPage,
    } = usePlanillaEmpleadosStore(
        useShallow(state => ({
            empleados: state.empleados,
            isLoading: state.isLoading,
            error: state.error,
            hasMore: state.hasMore,
            page: state.page,
            totalCount: state.totalCount,
            totalPages: state.totalPages,
            storedSearchQuery: state.searchQuery,
            storedFilters: state.filters,
            fetchEmpleados: state.fetchEmpleados,
            fetchPage: state.fetchPage,
        }))
    );

    // Busqueda y filtros sobreviven al remount (volver del perfil): el store es la fuente inicial.
    const [searchTerm, setSearchTerm] = useState(storedSearchQuery ?? '');
    const debouncedSearch = useDebounce(searchTerm, 300);
    const [estado, setEstado] = useState<EstadoFiltro>(() => estadoInicial(storedFilters?.estado));
    const [departamento, setDepartamento] = useState<string>(storedFilters?.departamento ?? DEPARTAMENTO_TODOS);

    const { departamentos, fetchDepartamentos } = useDepartamentosStore();
    // "Sin departamento" se calcula contra el catalogo: hasta que cargue no se puede pedir esa lista (un catalogo
    // vacio por no cargado devolveria a todos los empleados). Un catalogo realmente vacio tambien queda "listo".
    const [catalogoCargado, setCatalogoCargado] = useState(false);
    useEffect(() => {
        let vivo = true;
        Promise.resolve(fetchDepartamentos?.()).then(() => { if (vivo) setCatalogoCargado(true); });
        return () => { vivo = false; };
    }, [fetchDepartamentos]);
    const catalogo = useMemo(
        () => departamentos.filter((d) => d.estado !== 'inactivo').map((d) => d.nombre),
        [departamentos]
    );
    const colorPorDepartamento = useMemo(
        () => new Map(departamentos.map((d) => [d.nombre, d.color_key])),
        [departamentos]
    );

    const estadoFiltro = estado === 'todos' ? undefined : estado;
    const { resumen, anticipos, resumenError, anticiposError, isLoading: resumenLoading, reload } =
        useEmpleadosResumen({ catalogo, estado: estadoFiltro });

    const filters = useMemo<EmpleadoFilters>(() => {
        const f: EmpleadoFilters = { estado: estadoFiltro };
        if (departamento !== DEPARTAMENTO_TODOS) {
            f.departamento = departamento;
            if (departamento === SIN_DEPARTAMENTO) f.catalogoDepartamentos = catalogo;
        }
        return f;
    }, [estadoFiltro, departamento, catalogo]);

    const esperandoCatalogo = departamento === SIN_DEPARTAMENTO && !catalogoCargado && catalogo.length === 0;

    useEffect(() => {
        if (esperandoCatalogo) return;
        fetchEmpleados(1, debouncedSearch, filters);
    }, [debouncedSearch, filters, fetchEmpleados, esperandoCatalogo]);

    const handleLoadMore = useCallback(() => {
        fetchEmpleados(page + 1, debouncedSearch, filters);
    }, [fetchEmpleados, page, debouncedSearch, filters]);

    const handlePageChange = useCallback((newPage: number) => {
        fetchPage(newPage, debouncedSearch, filters);
        document.getElementById('empleados-table-top')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, [fetchPage, debouncedSearch, filters]);

    // Un fetch fallido no puede quedar indistinguible de una lista vacia: reintenta la pagina 1.
    const handleRetry = useCallback(() => {
        fetchEmpleados(1, debouncedSearch, filters);
    }, [fetchEmpleados, debouncedSearch, filters]);

    const [mostrarImportar, setMostrarImportar] = useState(false);
    const handleImportado = useCallback(() => {
        handleRetry();
        reload();
    }, [handleRetry, reload]);

    // ── Acciones de fila ──
    const { profile } = useAuthStore();
    const esOperativo = esRolOperativo(profile?.roles ?? (profile?.role ? [profile.role] : []));
    const canEdit = permission?.can_edit ?? false;
    const canCreate = permission?.can_create ?? false;
    const [accion, setAccion] = useState<Accion | null>(null);
    const { quincenas } = useQuincenasStore();
    const quincenaActiva = useMemo(() => encontrarQuincenaActiva(quincenas), [quincenas]);

    const abrirPerfil = (emp: Empleado) => navigate(`/planilla/empleados/${emp.id}`);
    const handleMenuSelect = (emp: Empleado, id: string) => {
        switch (id as EmpleadoMenuAction) {
            case 'perfil':
            case 'editar':
                abrirPerfil(emp);
                break;
            case 'incidencia':
                setAccion({ tipo: 'incidencia', empleado: emp });
                break;
            case 'anticipo':
                setAccion({ tipo: 'anticipo', empleado: emp });
                break;
            case 'baja':
                setAccion({ tipo: 'baja', empleado: emp });
                break;
        }
    };
    const menuFor = (emp: Empleado) => buildEmpleadoMenuItems({ empleado: emp, canEdit, esOperativo, t });
    const cerrarAccion = () => setAccion(null);

    const cuotas = anticipos?.cuotaPorEmpleado;
    const rowProps = (emp: Empleado) => ({
        empleado: emp,
        colorKey: emp.departamento ? colorPorDepartamento.get(emp.departamento) : undefined,
        cuotaAnticipo: cuotas?.get(emp.id),
        menuItems: menuFor(emp),
        onMenuSelect: (id: string) => handleMenuSelect(emp, id),
        onOpen: () => abrirPerfil(emp),
    });

    const buscando = searchTerm.trim() !== '';

    return (
        <div className="mx-auto mt-md flex w-full max-w-7xl animate-in flex-col gap-lg px-4 pb-24 duration-300 fade-in sm:px-6 md:pb-0 lg:px-8">
            <PageHeader
                eyebrow={t('empleados.lista.eyebrow')}
                title={t('empleados.lista.titulo')}
                description={t('empleados.lista.descripcion')}
                actions={canCreate ? (
                    <div className="flex items-center gap-sm">
                        <Button variant="secondary" onClick={() => setMostrarImportar(true)} className="flex h-[42px] w-auto items-center justify-center p-sm md:px-md">
                            <Upload size={18} className="sm:mr-2" />
                            <span className="hidden sm:inline-block">{t('empleados.importacion_action_abrir')}</span>
                        </Button>
                        <Button onClick={() => navigate('/planilla/empleados/nuevo')} className="flex h-[42px] w-auto items-center justify-center p-sm md:px-md">
                            <Plus size={18} className="sm:mr-2" />
                            <span className="hidden sm:inline-block">{t('empleados.new_employee')}</span>
                        </Button>
                    </div>
                ) : undefined}
            />

            <EmpleadosKpis
                resumen={resumen}
                anticipos={anticipos}
                resumenError={resumenError}
                anticiposError={anticiposError}
                isLoading={resumenLoading}
                onRetry={reload}
            />

            <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-lg border border-border bg-white shadow-cards">
                <div className="border-b border-border p-md">
                    <EmpleadosFiltros
                        search={searchTerm}
                        onSearchChange={setSearchTerm}
                        estado={estado}
                        onEstadoChange={setEstado}
                        departamento={departamento}
                        onDepartamentoChange={setDepartamento}
                        catalogo={catalogo}
                        chips={resumen?.chips ?? null}
                    />
                </div>

                {esperandoCatalogo || (isLoading && empleados.length === 0) ? (
                    <PageLoader label={t('common.loading')} />
                ) : error && empleados.length === 0 ? (
                    <div className="flex min-h-[400px] flex-col items-center justify-center p-xl">
                        <Banner
                            variant="error"
                            title={t('empleados.error_cargar')}
                            description={error}
                            action={<Button variant="secondary" onClick={handleRetry}>{t('common.retry')}</Button>}
                            className="max-w-112"
                        />
                    </div>
                ) : empleados.length === 0 ? (
                    <div className="flex min-h-[400px] flex-col items-center justify-center p-xl text-center">
                        <div className="mb-md flex h-16 w-16 items-center justify-center rounded-full bg-surface">
                            {buscando
                                ? <Search size={32} className="text-text-secondary/50" />
                                : <Users size={32} className="text-text-secondary/50" />}
                        </div>
                        <h3 className="text-h3 text-heading">
                            {buscando ? `${t('common.no_results')} "${searchTerm}"` : t('empleados.no_employees')}
                        </h3>
                        <p className="mt-xs max-w-[300px] text-body text-text-secondary">
                            {buscando ? t('empleados.no_employees_desc_search') : t('empleados.no_employees_desc_empty')}
                        </p>
                        {buscando && (
                            <Button variant="secondary" className="mt-md" onClick={() => setSearchTerm('')}>
                                {t('common.clear_search')}
                            </Button>
                        )}
                    </div>
                ) : !isDesktop ? (
                    <div>
                        <div className="grid grid-cols-1 gap-md bg-surface/10 p-md">
                            {empleados.map((emp) => <EmpleadoCard key={emp.id} {...rowProps(emp)} />)}
                        </div>
                        {hasMore && (
                            <LoadMoreButton
                                onClick={handleLoadMore}
                                isLoading={isLoading}
                                label={t('empleados.load_more')}
                                loadingLabel={t('common.loading')}
                            />
                        )}
                    </div>
                ) : (
                    <div className="flex w-full flex-col">
                        <div id="empleados-table-top" />
                        <div className="relative">
                            {isLoading && (
                                <div className="absolute inset-0 z-10 flex items-center justify-center rounded-sm bg-white/70">
                                    <Loader2 size={28} className="animate-spin text-primary" />
                                </div>
                            )}
                            <div className="overflow-x-auto">
                                <table className="w-full border-collapse text-left">
                                    <thead>
                                        <tr className="border-b border-border bg-surface text-caption uppercase tracking-wider text-text-secondary">
                                            <th className="w-[30%] p-3 font-semibold">{t('empleados.table_employee')}</th>
                                            <th className="w-[16%] p-3 font-semibold">{t('empleados.table_position')}</th>
                                            <th className="w-[16%] p-3 font-semibold">{t('empleados.table_department')}</th>
                                            <th className="w-[12%] p-3 font-semibold">{t('empleados.table_hire_date')}</th>
                                            <th className="w-[10%] p-3 text-right font-semibold">{t('empleados.table_salary')}</th>
                                            <th className="w-[10%] p-3 text-center font-semibold">{t('empleados.table_status')}</th>
                                            <th className="w-[6%] p-3" />
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {empleados.map((emp) => <EmpleadoRow key={emp.id} {...rowProps(emp)} />)}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                        {totalPages > 1 && (
                            <div className="border-t border-border p-md">
                                <Pagination
                                    currentPage={page}
                                    totalPages={totalPages}
                                    totalItems={totalCount}
                                    pageSize={PAGE_SIZE}
                                    onPageChange={handlePageChange}
                                />
                            </div>
                        )}
                    </div>
                )}
            </div>

            {mostrarImportar && (
                <ImportarEmpleadosModal onClose={() => setMostrarImportar(false)} onImportado={handleImportado} />
            )}

            {accion && (
                <IncidenciaTipoPanel
                    isOpen={accion.tipo === 'incidencia'}
                    empleadoNombre={accion.empleado.nombre_completo}
                    onClose={cerrarAccion}
                    onAnticipo={() => setAccion({ tipo: 'anticipo', empleado: accion.empleado })}
                    anticipoDisabledReason={accion.empleado.estado === 'activo' ? undefined : t('empleados.lista.menu.reason_no_activo')}
                    onNavigate={(path) => { cerrarAccion(); navigate(path); }}
                />
            )}

            {accion?.tipo === 'anticipo' && (
                <AnticipoModal
                    empleados={[accion.empleado]}
                    empleadoInicial={accion.empleado}
                    quincenaActivaFechaInicio={quincenaActiva?.fecha_inicio}
                    quincenaActivaFechaFin={quincenaActiva?.fecha_fin}
                    onClose={cerrarAccion}
                    onSaved={() => { cerrarAccion(); reload(); }}
                />
            )}

            {accion?.tipo === 'baja' && (
                <DarDeBajaModal
                    empleado={accion.empleado}
                    onClose={cerrarAccion}
                    onDone={() => { cerrarAccion(); handleRetry(); reload(); }}
                />
            )}
        </div>
    );
};
