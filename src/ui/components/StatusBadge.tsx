import { Badge } from './Badge';
import { useTranslation } from 'react-i18next';
import { getOrderStatusTone } from '../../config/orderStatusTone';

interface StatusBadgeProps {
    status: string;
    customLabel?: string;
}

const LABEL_KEYS = {
    approved: 'status.approved',
    delivered: 'status.delivered',
    'in preparation': 'status.in_preparation',
    pending: 'status.pending',
    draft: 'status.draft',
    cancelled: 'status.cancelled',
} as const;

export function StatusBadge({ status, customLabel }: StatusBadgeProps) {
    const { t } = useTranslation();
    const key = status.toLowerCase();
    const tone = getOrderStatusTone(status);
    const labelKey = LABEL_KEYS[key as keyof typeof LABEL_KEYS];
    const label = customLabel || (labelKey ? t(labelKey) : status);
    // Draft y desconocidos (neutral) no llevan punto, igual que antes.
    return <Badge variant={tone} label={label} dot={tone !== 'neutral'} />;
}
