import React from 'react';
import { useTranslation } from 'react-i18next';
import type { Customer } from '../../../../services/customerService';
import { CustomerRowMenu, type CustomerRowActions } from './CustomerRowMenu';
import { CustomerIdentity, PhoneCell, CityCell, PriceCell, SellerCell } from './CustomerRowParts';
import { isBulkEligible, allEligibleSelected } from './customerListRules';

export interface CustomerListSectionProps {
    customers: Customer[];
    /** Con permiso de asignar vendedor: checkboxes de seleccion en grupo. */
    selectable: boolean;
    selectedIds: ReadonlySet<string>;
    onToggle: (id: string) => void;
    /** Alterna seleccionar/deseleccionar todos los elegibles (no invitados) de la pagina. */
    onToggleAll: () => void;
    rowActions: CustomerRowActions;
}

const CHECKBOX = 'h-4 w-4 accent-primary disabled:cursor-not-allowed disabled:opacity-40';

/** Tabla desktop del listado de Clientes (ACL-04). */
export const CustomersTable: React.FC<CustomerListSectionProps> = ({ customers, selectable, selectedIds, onToggle, onToggleAll, rowActions }) => {
    const { t } = useTranslation();
    return (
        <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
                <thead>
                    <tr className="border-b border-border bg-surface text-caption uppercase tracking-wider text-text-secondary">
                        {selectable && (
                            <th className="w-10 p-md">
                                <input
                                    type="checkbox"
                                    className={CHECKBOX}
                                    aria-label={t('customers.list.selectAll')}
                                    checked={allEligibleSelected(customers, selectedIds)}
                                    onChange={onToggleAll}
                                />
                            </th>
                        )}
                        <th className="p-md font-semibold">{t('customers.list.columns.customer')}</th>
                        <th className="p-md font-semibold">{t('customers.list.columns.phone')}</th>
                        <th className="p-md font-semibold">{t('customers.list.columns.city')}</th>
                        <th className="p-md font-semibold">{t('customers.list.columns.priceList')}</th>
                        <th className="p-md font-semibold">{t('customers.list.columns.seller')}</th>
                        <th className="p-md text-right font-semibold"><span className="sr-only">{t('customers.list.columns.actions')}</span></th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                    {customers.map((customer) => {
                        const inactive = customer.status === 'inactivo';
                        return (
                            <tr key={customer.id} data-inactive={inactive} className={`transition-colors hover:bg-surface/50 ${inactive ? 'opacity-60' : ''}`}>
                                {selectable && (
                                    <td className="p-md">
                                        <input
                                            type="checkbox"
                                            className={CHECKBOX}
                                            aria-label={t('customers.list.row.select', { name: customer.business_name })}
                                            checked={selectedIds.has(customer.id)}
                                            disabled={!isBulkEligible(customer)}
                                            onChange={() => { if (isBulkEligible(customer)) onToggle(customer.id); }}
                                        />
                                    </td>
                                )}
                                <td className="p-md"><CustomerIdentity customer={customer} /></td>
                                <td className="p-md"><PhoneCell phone={customer.phone} /></td>
                                <td className="p-md"><CityCell customer={customer} /></td>
                                <td className="p-md"><PriceCell customer={customer} /></td>
                                <td className="p-md"><SellerCell customer={customer} /></td>
                                <td className="p-md text-right">
                                    <CustomerRowMenu customer={customer} presentation="popover" {...rowActions} />
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
};
