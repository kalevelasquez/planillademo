import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageSquareText } from 'lucide-react';
import { Button } from '../../../components/Button';
import { InputField } from '../../../components/InputField';
import { SelectField } from '../../../components/SelectField';
import { Badge } from '../../../components/Badge';
import { Skeleton } from '../../../components/Skeleton';
import { useHomeQuery } from '../../reports/home/useHomeQuery';
import { useToast } from '../../../../context/ToastContext';
import {
    WHATSAPP_TEMPLATE_EVENTS,
    WHATSAPP_TEMPLATE_EVENT_ORDER,
    WHATSAPP_TEMPLATE_LANGUAGES,
    WHATSAPP_TEMPLATE_NAME_RE,
    type WhatsappTemplateEvent,
} from '../../../../config/whatsappTemplateEvents';
import {
    WhatsappTemplateError,
    listWhatsappTemplates,
    upsertWhatsappTemplate,
    type WhatsappTemplate,
} from '../../../../services/whatsappTemplateService';

/** Orden inicial: lo guardado si es una permutacion valida de las variables del evento; si no, el orden por defecto. */
const initialKeys = (event: WhatsappTemplateEvent, saved: string[] | undefined): string[] => {
    const allowed: readonly string[] = WHATSAPP_TEMPLATE_EVENTS[event];
    const ok = saved && saved.length === allowed.length && allowed.every((k) => saved.includes(k));
    return ok ? [...saved] : [...allowed];
};

interface RowProps {
    event: WhatsappTemplateEvent;
    saved: WhatsappTemplate | undefined;
    onSaved: () => void;
}

/** Una fila por evento: nombre de plantilla en Meta, idioma, orden de variables y habilitacion. */
const TemplateRow: React.FC<RowProps> = ({ event, saved, onSaved }) => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const [name, setName] = useState(saved?.templateName ?? '');
    const [language, setLanguage] = useState(saved?.languageCode ?? 'es');
    const [enabled, setEnabled] = useState(saved?.enabled ?? false);
    const [keys, setKeys] = useState(() => initialKeys(event, saved?.paramKeys));
    const [busy, setBusy] = useState(false);
    const [nameError, setNameError] = useState<string | null>(null);
    const [keysError, setKeysError] = useState<string | null>(null);

    const allowed = WHATSAPP_TEMPLATE_EVENTS[event];
    const languages = WHATSAPP_TEMPLATE_LANGUAGES.includes(language) ? WHATSAPP_TEMPLATE_LANGUAGES : [...WHATSAPP_TEMPLATE_LANGUAGES, language];

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy) return;
        const trimmed = name.trim();
        const invalidName = !WHATSAPP_TEMPLATE_NAME_RE.test(trimmed);
        const duplicates = new Set(keys).size !== keys.length;
        setNameError(invalidName ? t('settings.whatsappTemplates.errors.invalidName') : null);
        setKeysError(duplicates ? t('settings.whatsappTemplates.errors.duplicateKeys') : null);
        if (invalidName || duplicates) return;
        setBusy(true);
        try {
            await upsertWhatsappTemplate({ eventType: event, name: trimmed, language, paramKeys: keys, enabled });
            showToast(t('settings.whatsappTemplates.saved'), 'success');
            onSaved();
        } catch (err) {
            showToast(t(err instanceof WhatsappTemplateError ? err.i18nKey : 'settings.whatsappTemplates.errors.generic'), 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <form data-testid={`wa-template-${event}`} onSubmit={handleSubmit} className="flex flex-col gap-md p-md sm:p-lg border-b border-border last:border-b-0">
            <div className="flex items-start justify-between gap-sm">
                <div className="min-w-0">
                    <h3 className="text-body font-bold text-heading">{t(`settings.whatsappTemplates.events.${event}.title`)}</h3>
                    <p className="text-caption text-text-secondary">{t(`settings.whatsappTemplates.events.${event}.description`)}</p>
                </div>
                <Badge variant={event === 'order_status' ? 'info' : 'accent'} label={t(`settings.whatsappTemplates.category.${event === 'order_status' ? 'utility' : 'marketing'}`)} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-md max-w-[40rem]">
                <InputField
                    id={`wa-tpl-name-${event}`}
                    label={t('settings.whatsappTemplates.fields.name')}
                    value={name}
                    error={nameError ?? undefined}
                    onChange={(e) => {
                        setName(e.target.value);
                        setNameError(null);
                    }}
                />
                <SelectField
                    id={`wa-tpl-lang-${event}`}
                    label={t('settings.whatsappTemplates.fields.language')}
                    placeholder=""
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    options={languages.map((l) => ({ value: l, label: l }))}
                />
            </div>

            <div className="flex flex-col gap-sm max-w-[40rem]">
                <p className="text-caption font-semibold text-text-secondary">{t('settings.whatsappTemplates.fields.params')}</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-md">
                    {keys.map((key, i) => (
                        <SelectField
                            key={i}
                            data-param={i}
                            label={t('settings.whatsappTemplates.fields.position', { n: i + 1 })}
                            placeholder=""
                            value={key}
                            onChange={(e) => {
                                setKeys((prev) => prev.map((k, j) => (j === i ? e.target.value : k)));
                                setKeysError(null);
                            }}
                            options={allowed.map((k) => ({ value: k, label: t(`settings.whatsappTemplates.params.${k}`) }))}
                        />
                    ))}
                </div>
                {keysError && <p role="alert" className="text-caption text-error">{keysError}</p>}
            </div>

            <label className="flex items-center gap-sm text-body text-heading w-fit cursor-pointer">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4 accent-primary" />
                {t('settings.whatsappTemplates.fields.enabled')}
            </label>
            <p className="text-caption text-text-secondary -mt-sm">{t('settings.whatsappTemplates.enabledHelp')}</p>

            <div>
                <Button type="submit" disabled={busy}>{t('settings.whatsappTemplates.save')}</Button>
            </div>
        </form>
    );
};

/**
 * "Plantillas de WhatsApp" (solo admin; el servidor tambien lo exige). Una fila por evento con el nombre de la
 * plantilla aprobada en Meta, idioma, orden de variables y habilitacion (kill switch por plantilla).
 */
export const WhatsappTemplatesSection: React.FC = () => {
    const { t } = useTranslation();
    const fetcher = useCallback(() => listWhatsappTemplates(), []);
    const q = useHomeQuery<WhatsappTemplate[]>(fetcher);

    const loadError = !q.data && q.error
        ? t(q.error instanceof WhatsappTemplateError ? q.error.i18nKey : 'settings.whatsappTemplates.errors.generic')
        : null;

    return (
        <div className="bg-white rounded-lg shadow-cards border border-border overflow-hidden">
            <div className="p-md sm:p-lg border-b border-border flex items-center gap-sm">
                <MessageSquareText size={20} className="text-primary shrink-0" />
                <div className="min-w-0">
                    <h2 className="text-body sm:text-h3 font-bold text-heading truncate">{t('settings.whatsappTemplates.title')}</h2>
                    <p className="text-[10px] sm:text-caption text-text-secondary">{t('settings.whatsappTemplates.subtitle')}</p>
                </div>
            </div>

            {loadError ? (
                <p role="alert" className="p-md sm:p-lg text-body text-error">{loadError}</p>
            ) : !q.data ? (
                <div data-testid="wa-templates-loading" className="p-md sm:p-lg"><Skeleton className="h-40 w-full" /></div>
            ) : (
                WHATSAPP_TEMPLATE_EVENT_ORDER.map((event) => (
                    <TemplateRow
                        key={`${event}-${q.updatedAt?.getTime() ?? 0}`}
                        event={event}
                        saved={q.data?.find((tpl) => tpl.eventType === event)}
                        onSaved={q.retry}
                    />
                ))
            )}
        </div>
    );
};
