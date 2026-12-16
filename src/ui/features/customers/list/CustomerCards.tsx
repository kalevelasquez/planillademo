import React from 'react';
import { useTranslation } from 'react-i18next';
import { CustomerRowMenu } from './CustomerRowMenu';
import { CustomerIdentity, PhoneCell, CityCell, PriceCell, SellerCell } from './CustomerRowParts';
import type { CustomerListSectionProps } from './CustomersTable';
import { allEligibleSelected, isBulkEligible } from './customerListRules';

const CHECKBOX = 'h-4 w-4 accent-primary disabled:cursor-not-allowed disabled:opacity-40';

/** Tarjetas moviles (<1024px) del listado de Clientes (ACL-11); el menu abre como bottom sheet. */
export const CustomerCards: React.FC<CustomerListSectionProps> = ({ customers, selectable, selectedIds, onToggle, onToggleAll, rowActions }) => {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-md bg-surface/10 p-md">
            {selectable && (
                <label className="flex items-center gap-2 text-caption font-semibold text-text-secondary">
                    <input
                        type="checkbox"
                        className={CHECKBOX}
                        aria-label={t('customers.list.selectAll')}
                        checked={allEligibleSelected(customers, selectedIds)}
                        onChange={onToggleAll}
                    />
                    {t('customers.list.selectAll')}
                </label>
            )}
            {customers.map((customer) => {
                const inactive = customer.status === 'inactivo';
                return (
                    <div key={customer.id} data-inactive={inactive} className={`flex flex-col gap-sm rounded-lg border border-border bg-white p-md shadow-cards ${inactive ? 'opacity-60' : ''}`}>
                        <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-start gap-2">
                                {selectable && (
                                    <input
                                        type="checkbox"
                                        className={`mt-2 ${CHECKBOX}`}
                                        aria-label={t('customers.list.row.select', { name: customer.business_name })}
                                        checked={selectedIds.has(customer.id)}
                                        disabled={!isBulkEligible(customer)}
                                        onChange={() => { if (isBulkEligible(customer)) onToggle(customer.id); }}
                                    />
                                )}
                                <CustomerIdentity customer={customer} />
                            </div>
                            <CustomerRowMenu customer={customer} presentation="sheet" {...rowActions} />
                        </div>
                        <div className="flex flex-col gap-xs border-t border-border/50 pt-sm">
                            <PhoneCell phone={customer.phone} />
                            <CityCell customer={customer} />
                            <div className="flex items-start justify-between gap-2">
                                <PriceCell customer={customer} />
                                <SellerCell customer={customer} />
                            </div>
                        </div>
                    </div>
                );
            })}
        </div>
    );
};
