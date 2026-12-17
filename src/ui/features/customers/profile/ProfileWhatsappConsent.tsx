import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { usePermission } from '../../../../hooks/usePermission';
import { useToast } from '../../../../context/ToastContext';
import {
    WhatsappConsentError,
    listCustomerConsents,
    setCustomerConsent,
    type ConsentCategory,
    type ConsentRow,
    type ConsentStatus,
} from '../../../../services/whatsappConsentService';
import { Badge, type BadgeVariant } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { ConfirmModal } from '../../../components/ConfirmModal';
import { HomeBlock } from '../../reports/home/HomeBlock';
import { useHomeQuery } from '../../reports/home/useHomeQuery';
import { deriveCurrentConsent, type CurrentConsentStatus } from './consentState';
import { formatSvShortDate } from './profileFormat';

const CATEGORIES: readonly ConsentCategory[] = ['marketing', 'utility'];
const HISTORY_SHOWN = 5;
const MIN_NOTE = 3;

const STATUS_VARIANT: Record<CurrentConsentStatus, BadgeVariant> = {
    opted_in: 'success',
    opted_out: 'error',
    minimal: 'warning',
    none: 'neutral',
};

const MODAL_TITLE_KEY: Record<ConsentStatus, ParseKeys> = {
    opted_in: 'customerProfile.consent.modal.titleIn',
    opted_out: 'customerProfile.consent.modal.titleOut',
    minimal: 'customerProfile.consent.modal.titleMinimal',
};

interface PendingAction {
    category: ConsentCategory;
    status: ConsentStatus;
}

/**
 * Consentimiento de WhatsApp del cliente (2a): estado vigente por categoria, ultimas 5 entradas y, con permiso de
 * edicion (`clientes.can_edit`), registrar aceptacion/baja tomada fuera del chat con nota obligatoria (evidencia).
 */
export const ProfileWhatsappConsent: React.FC<{ customerId: string }> = ({ customerId }) => {
    const { t, i18n } = useTranslation();
    const { showToast } = useToast();
    const canEdit = usePermission('clientes')?.can_edit === true;

    const fetcher = useCallback(() => listCustomerConsents(customerId), [customerId]);
    const q = useHomeQuery<ConsentRow[]>(fetcher);
    const rows = useMemo(() => q.data ?? [], [q.data]);
    const current = useMemo(() => deriveCurrentConsent(rows), [rows]);

    const [pending, setPending] = useState<PendingAction | null>(null);
    const [note, setNote] = useState('');
    const [noteError, setNoteError] = useState(false);
    const [saving, setSaving] = useState(false);

    const open = (action: PendingAction) => {
        setNote('');
        setNoteError(false);
        setPending(action);
    };
    const close = () => {
        if (!saving) setPending(null);
    };

    const confirm = async () => {
        if (!pending || saving) return;
        if (note.trim().length < MIN_NOTE) {
            setNoteError(true);
            return;
        }
        setSaving(true);
        try {
            await setCustomerConsent({ customerId, category: pending.category, status: pending.status, note });
            showToast(t('customerProfile.consent.toast.saved'), 'success');
            setPending(null);
            q.retry();
        } catch (e) {
            showToast(t(e instanceof WhatsappConsentError ? e.i18nKey : 'customerProfile.consent.errors.generic'), 'error');
        } finally {
            setSaving(false);
        }
    };

    const blockStatus = q.data ? 'ready' : q.error ? 'error' : 'loading';
    const lang = i18n.language;

    return (
        <HomeBlock
            title={t('customerProfile.consent.title')}
            status={blockStatus}
            onRetry={q.retry}
            skeletonClassName="h-28"
            staleError={Boolean(q.data && q.error)}
        >
            <div className="bg-white rounded-lg shadow-cards border border-border divide-y divide-border">
                {CATEGORIES.map((category) => {
                    const state = current[category];
                    return (
                        <div key={category} className="p-md flex flex-col sm:flex-row sm:items-center gap-sm sm:justify-between">
                            <div className="min-w-0 flex flex-col gap-xs">
                                <div className="flex items-center gap-sm">
                                    <span className="text-body font-semibold text-heading">{t(`customerProfile.consent.categories.${category}`)}</span>
                                    <Badge variant={STATUS_VARIANT[state.status]} label={t(`customerProfile.consent.status.${state.status}`)} dot />
                                </div>
                                {state.row && (
                                    <p className="text-caption text-text-secondary">
                                        {t(`customerProfile.consent.source.${state.row.source}`)} · {formatSvShortDate(state.row.createdAt, lang, true)}
                                    </p>
                                )}
                            </div>
                            {canEdit && (
                                <div className="flex gap-sm shrink-0">
                                    <Button variant="outline-secondary" size="sm" onClick={() => open({ category, status: 'opted_in' })}>
                                        {t('customerProfile.consent.actions.optIn')}
                                    </Button>
                                    <Button variant="outline-secondary" size="sm" onClick={() => open({ category, status: 'opted_out' })}>
                                        {t('customerProfile.consent.actions.optOut')}
                                    </Button>
                                    {category === 'utility' && (
                                        <Button variant="outline-secondary" size="sm" onClick={() => open({ category, status: 'minimal' })}>
                                            {t('customerProfile.consent.actions.minimal')}
                                        </Button>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}

                {rows.length > 0 && (
                    <div className="p-md">
                        <h3 className="text-caption font-semibold text-text-secondary mb-xs">{t('customerProfile.consent.history.title')}</h3>
                        <ul className="flex flex-col gap-xs">
                            {rows.slice(0, HISTORY_SHOWN).map((r) => (
                                <li key={r.id} data-testid="consent-history-item" className="text-caption text-text-secondary">
                                    {formatSvShortDate(r.createdAt, lang, true)} · {t(`customerProfile.consent.categories.${r.category}`)} ·{' '}
                                    {t(`customerProfile.consent.status.${r.status}`)} · {t(`customerProfile.consent.source.${r.source}`)}
                                    {r.note ? ` — ${r.note}` : ''}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>

            <ConfirmModal
                isOpen={pending !== null}
                onClose={close}
                onConfirm={confirm}
                isLoading={saving}
                variant={pending?.status === 'opted_out' ? 'danger' : 'primary'}
                title={t(MODAL_TITLE_KEY[pending?.status ?? 'opted_in'])}
                confirmLabel={t('customerProfile.consent.modal.confirm')}
                cancelLabel={t('customerProfile.consent.modal.cancel')}
                message={
                    <div className="flex flex-col gap-sm text-left">
                        <p className="text-body">
                            {t('customerProfile.consent.modal.message', {
                                category: t(`customerProfile.consent.categories.${pending?.category ?? 'marketing'}`),
                            })}
                        </p>
                        <label htmlFor="consent-note" className="text-[11px] font-bold tracking-wide uppercase text-text-secondary">
                            {t('customerProfile.consent.modal.noteLabel')}
                        </label>
                        <textarea
                            id="consent-note"
                            rows={3}
                            maxLength={500}
                            value={note}
                            onChange={(e) => {
                                setNote(e.target.value);
                                setNoteError(false);
                            }}
                            placeholder={t('customerProfile.consent.modal.notePlaceholder')}
                            className="w-full px-3 py-2 rounded-lg text-sm border border-gray-200 focus:border-primary focus:ring-4 focus:ring-primary/10 outline-none"
                        />
                        {noteError && <p role="alert" className="text-caption text-error">{t('customerProfile.consent.modal.noteRequired')}</p>}
                    </div>
                }
            />
        </HomeBlock>
    );
};
