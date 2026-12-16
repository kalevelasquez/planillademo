import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CustomerCounts } from '../../../../services/customerService';
import { FilterChips } from '../../../components/FilterChips';
import { CUSTOMER_CHIPS, type CustomerChip } from './customerListRules';

const COUNT_KEY: Record<CustomerChip, keyof CustomerCounts> = {
    '': 'all',
    mayoreo: 'mayoreo',
    cliente: 'cliente',
    empleado: 'empleado',
    inactivos: 'inactive',
};

interface CustomerChipsProps {
    selected: CustomerChip;
    /** null mientras cargan (o tras un error): cada chip muestra "—". */
    counts: CustomerCounts | null;
    error: boolean;
    onChange: (chip: CustomerChip) => void;
}

/** Chips Todos / Mayoreo / Cliente / Empleado / Inactivos con conteos globales (ACL-02). */
export const CustomerChips: React.FC<CustomerChipsProps> = ({ selected, counts, error, onChange }) => {
    const { t } = useTranslation();
    const options = CUSTOMER_CHIPS.map((chip) => ({
        value: chip,
        label: t(`customers.list.chips.${chip === '' ? 'all' : chip}`),
        count: counts && !error ? counts[COUNT_KEY[chip]] : '—',
    }));
    return (
        <FilterChips
            options={options}
            selected={selected}
            onChange={(v) => onChange(v as CustomerChip)}
            ariaLabel={t('customers.list.chips.ariaLabel')}
        />
    );
};
