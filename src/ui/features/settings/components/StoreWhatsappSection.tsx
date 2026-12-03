import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, MessageCircle, Store } from 'lucide-react';
import { Button } from '../../../components/Button';
import { InputField } from '../../../components/InputField';
import { useToast } from '../../../../context/ToastContext';
import { formatPhoneForInput, normalizeSvPhone } from '../../../../utils/phoneUtils';
import {
    StoreConfigError,
    getStoreWhatsapp,
    setStoreWhatsapp,
} from '../../../../services/storeConfigService';

/**
 * "Tienda en linea > WhatsApp de la tienda" (solo admin; el servidor tambien lo exige).
 * El numero se guarda normalizado (`503XXXXXXXX`); vacio/Quitar = la tienda oculta "Pedir por WhatsApp".
 */
export const StoreWhatsappSection: React.FC = () => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const [loading, setLoading] = useState(true);
    const [saved, setSaved] = useState<string | null>(null);
    const [value, setValue] = useState('');
    const [busy, setBusy] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [fieldError, setFieldError] = useState<string | null>(null);

    const errorMessage = useCallback(
        (e: unknown) => t(e instanceof StoreConfigError ? e.i18nKey : 'settings.storeWhatsapp.error'),
        [t],
    );

    useEffect(() => {
        let alive = true;
        getStoreWhatsapp()
            .then((n) => {
                if (!alive) return;
                setSaved(n);
                setValue(n ? formatPhoneForInput(n) : '');
            })
            .catch((e) => alive && setLoadError(errorMessage(e)))
            .finally(() => alive && setLoading(false));
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const preview = normalizeSvPhone(value);

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy) return;
        if (value.trim() !== '' && !preview) {
            setFieldError(t('settings.storeWhatsapp.invalid'));
            return;
        }
        setFieldError(null);
        setBusy(true);
        try {
            const n = await setStoreWhatsapp(value.trim() === '' ? null : value);
            setSaved(n);
            setValue(n ? formatPhoneForInput(n) : '');
            showToast(t(n ? 'settings.storeWhatsapp.saved' : 'settings.storeWhatsapp.cleared'), 'success');
        } catch (err) {
            showToast(errorMessage(err), 'error');
        } finally {
            setBusy(false);
        }
    };

    const handleClear = async () => {
        if (busy) return;
        setFieldError(null);
        setBusy(true);
        try {
            await setStoreWhatsapp(null);
            setSaved(null);
            setValue('');
            showToast(t('settings.storeWhatsapp.cleared'), 'success');
        } catch (err) {
            showToast(errorMessage(err), 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="bg-white rounded-lg shadow-cards border border-border overflow-hidden">
            <div className="p-md sm:p-lg border-b border-border flex items-center gap-sm">
                <Store size={20} className="text-primary shrink-0" />
                <div className="min-w-0">
                    <h2 className="text-body sm:text-h3 font-bold text-heading truncate">{t('settings.storeWhatsapp.title')}</h2>
                    <p className="text-[10px] sm:text-caption text-text-secondary">{t('settings.storeWhatsapp.label')}</p>
                </div>
            </div>

            <div className="p-md sm:p-lg">
                {loading ? (
                    <p role="status" className="flex items-center gap-sm text-body text-text-secondary">
                        <Loader2 size={18} className="animate-spin text-primary" />
                        {t('settings.storeWhatsapp.loading')}
                    </p>
                ) : loadError ? (
                    <p role="alert" className="text-body text-error">
                        {loadError}
                    </p>
                ) : (
                    <form onSubmit={handleSave} className="flex flex-col gap-md max-w-[28rem]">
                        <InputField
                            id="store-whatsapp"
                            label={t('settings.storeWhatsapp.label')}
                            icon={<MessageCircle size={18} />}
                            mask="phone"
                            value={value}
                            error={fieldError ?? undefined}
                            onChange={(e) => {
                                setValue(e.target.value);
                                setFieldError(null);
                            }}
                        />
                        <p className="text-caption text-text-secondary">{t('settings.storeWhatsapp.help')}</p>
                        {preview && (
                            <p className="text-caption text-text-secondary">
                                {t('settings.storeWhatsapp.preview')}:{' '}
                                <span className="font-mono text-heading break-all">{`https://wa.me/${preview}`}</span>
                            </p>
                        )}
                        <div className="flex gap-sm">
                            <Button variant="ghost" type="button" onClick={handleClear} disabled={busy || !saved}>
                                {t('settings.storeWhatsapp.clear')}
                            </Button>
                            <Button type="submit" disabled={busy}>
                                {t('settings.storeWhatsapp.save')}
                            </Button>
                        </div>
                    </form>
                )}
            </div>
        </div>
    );
};
