import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { Building, Loader2, Plus, Search } from 'lucide-react';
import { useDebounce } from '../../../hooks/useDebounce';
import { usePermissions } from '../../../hooks/usePermissions';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { customerService, PAGE_SIZE, type Customer, type CustomerFilters } from '../../../services/customerService';
import { useOrderStore } from '../../../store/orderStore';
import { useCustomerStore } from '../../../store/customerStore';
import { useCustomerManagement } from './hooks/useCustomerManagement';
import { useCustomerStatusChange } from './hooks/useCustomerStatusChange';
import { CustomerFormModal } from './components/CustomerFormModal';
import { AssignSellerModal } from './components/AssignSellerModal';
import { CustomerChips } from './list/CustomerChips';
import { UnassignedBanner } from './list/UnassignedBanner';
import { CustomersTable } from './list/CustomersTable';
import { CustomerCards } from './list/CustomerCards';
import { BulkAssignSellerModal } from './list/BulkAssignSellerModal';
import type { CustomerRowActions } from './list/CustomerRowMenu';
import { useCustomerCounts } from './list/useCustomerCounts';
import { applyChip, bannerMode, filtersToChip, isBulkEligible, type CustomerChip } from './list/customerListRules';
import { BulkActionBar } from '../orders/list/BulkActionBar';
import { Button } from '../../components/Button';
import { InputField } from '../../components/InputField';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { PageHeader } from '../../components/PageHeader';
import { Pagination } from '../../components/Pagination';

interface CustomerListViewProps {
    onStartOrder?: () => void;
}

export const CustomerListView: React.FC<CustomerListViewProps> = ({ onStartOrder }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const isDesktop = useMediaQuery('(min-width: 1024px)');
    const { setCustomer } = useOrderStore();
    const { canAssignSeller } = usePermissions();

    const {
        customers, isLoading, hasMore, page, totalCount, totalPages, filters,
        fetchCustomers, fetchPage, setFilters, updateStoreCustomer,
    } = useCustomerStore(
        useShallow(state => ({
            customers: state.customers,
            isLoading: state.isLoading,
            hasMore: state.hasMore,
            page: state.page,
            totalCount: state.totalCount,
            totalPages: state.totalPages,
            filters: state.filters,
            fetchCustomers: state.fetchCustomers,
            fetchPage: state.fetchPage,
            setFilters: state.setFilters,
            updateStoreCustomer: state.updateCustomer,
        }))
    );

    // ── Busqueda (se siembra con la del store: sobrevive a ir al perfil y volver) ──
    const [searchTerm, setSearchTerm] = useState(() => useCustomerStore.getState().searchQuery);
    const debouncedSearch = useDebounce(searchTerm, 300);

    // Al cambiar busqueda o filtros → siempre vuelve a pagina 1
    useEffect(() => {
        fetchCustomers(1, debouncedSearch, filters);
    }, [debouncedSearch, fetchCustomers, filters]);

    // ── Conteos de los chips y refresco tras cambios ──
    const [refreshKey, setRefreshKey] = useState(0);
    const bumpCounts = useCallback(() => setRefreshKey((k) => k + 1), []);
    const hideGuests = filters.hideGuests === true;
    const { counts, error: countsError } = useCustomerCounts(hideGuests, refreshKey);

    const refreshList = useCallback(() => {
        if (isDesktop) fetchPage(page, debouncedSearch, filters);
        else fetchCustomers(1, debouncedSearch, filters);
    }, [isDesktop, fetchPage, fetchCustomers, page, debouncedSearch, filters]);

    const refreshAll = useCallback(() => {
        bumpCounts();
        refreshList();
    }, [bumpCounts, refreshList]);

    // ── Seleccion (se limpia al cambiar chip, busqueda, toggle de invitados o pagina) ──
    const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
    const clearSelection = () => setSelectedIds(new Set());

    const toggleSelected = (id: string) =>
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });

    const toggleAll = () => {
        const eligible = customers.filter(isBulkEligible).map((c) => c.id);
        const allSelected = eligible.length > 0 && eligible.every((id) => selectedIds.has(id));
        setSelectedIds(allSelected ? new Set() : new Set(eligible));
    };

    // ── Filtros ──
    const handleChip = (chip: CustomerChip) => {
        clearSelection();
        setFilters(applyChip(filters, chip));
    };
    const handleHideGuests = (checked: boolean) => {
        clearSelection();
        setFilters({ ...filters, hideGuests: checked });
    };
    const handleSearch = (value: string) => {
        clearSelection();
        setSearchTerm(value);
    };
    const handleAssignGroup = () => {
        clearSelection();
        setFilters({ hideGuests: true, status: 'activo', unassigned: true } satisfies CustomerFilters);
    };
    const handleShowAll = () => {
        clearSelection();
        setFilters(applyChip(filters, ''));
    };

    // ── Paginacion ──
    const handleLoadMore = useCallback(() => {
        fetchCustomers(page + 1, debouncedSearch, filters);
    }, [fetchCustomers, page, debouncedSearch, filters]);

    const handlePageChange = useCallback((newPage: number) => {
        clearSelection();
        fetchPage(newPage, debouncedSearch, filters);
        document.getElementById('customer-table-top')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, [fetchPage, debouncedSearch, filters]);

    // ── Gestion de clientes (crear / editar / asignar) ──
    const mgmt = useCustomerManagement({ onCustomerChanged: bumpCounts });
    const statusChange = useCustomerStatusChange({ onChanged: refreshAll });

    const [assignTarget, setAssignTarget] = useState<Customer | null>(null);
    const [assignFailed, setAssignFailed] = useState(false);
    const [bulkOpen, setBulkOpen] = useState(false);

    // El PUT de edicion no trae el join del vendedor: se resuelve el nombre con la lista de vendedores.
    const rows = useMemo(() => {
        const names = new Map(mgmt.sellers.map((s) => [s.id, s.full_name]));
        return customers.map((c) =>
            c.assigned_seller_id && !c.seller && names.has(c.assigned_seller_id)
                ? { ...c, seller: { full_name: names.get(c.assigned_seller_id) as string } }
                : c);
    }, [customers, mgmt.sellers]);

    const rowActions: CustomerRowActions = {
        onOrder: (customer) => {
            setCustomer(customer);
            if (onStartOrder) onStartOrder();
            else navigate('/catalogo');
        },
        onAssign: (customer) => { setAssignFailed(false); setAssignTarget(customer); },
        onHistory: (customer) => navigate(`/clientes/${customer.id}`),
        onEdit: mgmt.openEditModal,
        onStatus: statusChange.request,
        onLinkChanged: bumpCounts,
    };

    const bulkTargets = rows.filter((c) => selectedIds.has(c.id) && isBulkEligible(c));
    const assignOne = async (customerId: string, sellerId: string) => {
        await customerService.updateCustomerSeller(customerId, sellerId);
        updateStoreCustomer(customerId, { assigned_seller_id: sellerId });
    };

    const chip = filtersToChip(filters);
    const filtersActive = chip !== '' || filters.unassigned === true;
    const listProps = { customers: rows, selectable: canAssignSeller, selectedIds, onToggle: toggleSelected, onToggleAll: toggleAll, rowActions };
    const showSkeleton = isLoading && customers.length === 0;

    return (
        <div className="mx-auto mt-md flex w-full max-w-7xl animate-in flex-col gap-lg px-4 pb-24 duration-300 fade-in sm:px-6 md:pb-0 lg:px-8">
            <PageHeader
                icon={Building}
                eyebrow={t('customers.list.eyebrow')}
                title={t('customers.list.title')}
                description={t('customers.list.description')}
                className="mb-0 pb-md"
                actions={
                    <Button onClick={mgmt.openCreateModal} className="flex h-[42px] w-auto shrink-0 items-center justify-center p-sm shadow-sm md:px-md">
                        <Plus size={20} className="sm:mr-2" />
                        <span className="hidden sm:inline-block">{t('customers.list.newCustomer')}</span>
                    </Button>
                }
            />

            <UnassignedBanner
                mode={bannerMode(counts, { canAssignSeller })}
                count={counts?.unassigned ?? 0}
                filtering={filters.unassigned === true}
                onAssignGroup={handleAssignGroup}
                onShowAll={handleShowAll}
            />

            <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-lg border border-border bg-white shadow-cards">
                <div className="flex flex-col gap-sm border-b border-border bg-surface/40 p-md">
                    <CustomerChips selected={chip} counts={counts} error={countsError} onChange={handleChip} />
                    <div className="flex flex-row items-center gap-sm">
                        <InputField
                            isSearch
                            placeholder={t('customers.list.searchPlaceholder')}
                            value={searchTerm}
                            onChange={(e) => handleSearch(e.target.value)}
                            onClear={() => handleSearch('')}
                            className="min-w-0 flex-1"
                        />
                    </div>
                    <label className="flex w-fit cursor-pointer select-none items-center gap-2 text-caption font-semibold text-text-secondary">
                        <input
                            type="checkbox"
                            checked={hideGuests}
                            onChange={(e) => handleHideGuests(e.target.checked)}
                            className="h-4 w-4 accent-primary"
                        />
                        {t('customers.hideGuests')}
                    </label>
                </div>

                {canAssignSeller && selectedIds.size > 0 && (
                    <div className="border-b border-border p-md">
                        <BulkActionBar
                            count={selectedIds.size}
                            selectedLabel={t('customers.list.bulk.selected', { count: selectedIds.size })}
                            onClear={clearSelection}
                            actions={[{ id: 'assign', label: t('customers.list.bulk.assignSeller'), onClick: () => setBulkOpen(true) }]}
                        />
                    </div>
                )}

                {showSkeleton ? (
                    <div className="flex animate-pulse flex-col gap-sm p-md" aria-hidden="true">
                        {[1, 2, 3, 4, 5].map((i) => <div key={i} className="h-14 rounded bg-surface" />)}
                    </div>
                ) : customers.length === 0 ? (
                    <div className="flex min-h-[320px] flex-col items-center justify-center p-xl text-center">
                        <div className="mb-md flex h-16 w-16 items-center justify-center rounded-full bg-surface">
                            {searchTerm || filtersActive
                                ? <Search size={32} className="text-text-secondary/50" />
                                : <Building size={32} className="text-text-secondary/50" />}
                        </div>
                        <h3 className="text-h3 text-heading">
                            {searchTerm ? `${t('common.no_results')} "${searchTerm}"` : filtersActive ? t('customers.list.empty.filtered') : t('customers.no_customers')}
                        </h3>
                        <p className="mt-xs max-w-[300px] text-body text-text-secondary">
                            {searchTerm || filtersActive ? t('customers.no_customers_desc_search') : t('customers.no_customers_desc_empty')}
                        </p>
                        {searchTerm ? (
                            <Button variant="secondary" className="mt-md" onClick={() => handleSearch('')}>{t('common.clear_search')}</Button>
                        ) : !filtersActive ? (
                            <Button variant="secondary" className="mt-md" onClick={mgmt.openCreateModal}>{t('customers.add_first_customer')}</Button>
                        ) : null}
                    </div>
                ) : isDesktop ? (
                    <div className="flex w-full flex-col overflow-hidden">
                        <div id="customer-table-top" />
                        <div className="relative">
                            {isLoading && (
                                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/70">
                                    <Loader2 size={28} className="animate-spin text-primary" />
                                </div>
                            )}
                            <CustomersTable {...listProps} />
                        </div>
                        {totalPages > 1 && (
                            <div className="border-t border-border p-md">
                                <Pagination currentPage={page} totalPages={totalPages} totalItems={totalCount} pageSize={PAGE_SIZE} onPageChange={handlePageChange} />
                            </div>
                        )}
                    </div>
                ) : (
                    <div>
                        <CustomerCards {...listProps} />
                        {hasMore && (
                            <LoadMoreButton onClick={handleLoadMore} isLoading={isLoading} label={t('customers.load_more')} loadingLabel={t('common.loading')} />
                        )}
                    </div>
                )}
            </div>

            <CustomerFormModal
                isOpen={mgmt.isModalOpen}
                formData={mgmt.formData}
                isSubmitting={mgmt.isSubmitting}
                error={mgmt.error}
                updateField={mgmt.updateField}
                closeModal={mgmt.closeModal}
                handleSaveCustomer={mgmt.handleSaveCustomer}
                sellers={mgmt.sellers}
                canAssignSeller={canAssignSeller}
                linkedAt={customers.find((c) => c.id === mgmt.formData.id)?.linked_at}
            />
            {assignTarget && (
                <AssignSellerModal
                    isOpen
                    customer={assignTarget}
                    sellers={mgmt.sellers}
                    isSaving={mgmt.isAssigningSeller !== null}
                    hasError={assignFailed}
                    onClose={() => { setAssignTarget(null); setAssignFailed(false); }}
                    onAssign={async (id, sellerId) => {
                        setAssignFailed(false);
                        const ok = await mgmt.handleAssignSeller(id, sellerId);
                        if (ok) {
                            setAssignTarget(null);
                            refreshAll();
                        } else {
                            setAssignFailed(true);
                        }
                    }}
                />
            )}
            <BulkAssignSellerModal
                isOpen={bulkOpen}
                targets={bulkTargets}
                sellers={mgmt.sellers}
                assign={assignOne}
                onClose={() => setBulkOpen(false)}
                onFinished={() => {
                    setBulkOpen(false);
                    clearSelection();
                    refreshAll();
                }}
            />
            {statusChange.modal}
        </div>
    );
};
