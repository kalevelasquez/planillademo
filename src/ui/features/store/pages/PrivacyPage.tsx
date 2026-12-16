import React from 'react';
import { useTranslation } from 'react-i18next';

export const PRIVACY_CONTACT_EMAIL = 'kalexis.velasquez@gmail.com';

const SECTIONS = [
    { key: 'controller', withContact: true },
    { key: 'data', withContact: false },
    { key: 'purpose', withContact: false },
    { key: 'whatsapp', withContact: false },
    { key: 'sharing', withContact: false },
    { key: 'retention', withContact: false },
    { key: 'rights', withContact: true },
    { key: 'changes', withContact: false },
] as const;

/**
 * `/privacidad`: politica de privacidad publica (requerida como "Privacy Policy URL" para publicar
 * la app de WhatsApp Cloud API en Meta). Copy en i18n (`store.privacy.*`); solo el correo es constante.
 */
const PrivacyPage: React.FC = () => {
    const { t } = useTranslation();

    return (
        <div className="mx-auto w-full max-w-[40rem] px-md py-8 md:py-12">
            <div className="flex flex-col gap-lg rounded-lg border border-border bg-surface-paper px-lg py-xl shadow-cards">
                <header className="flex flex-col gap-xs">
                    <h1 className="font-display text-3xl">{t('store.privacy.title')}</h1>
                    <p className="text-sm text-text-secondary">{t('store.privacy.lastUpdated')}</p>
                </header>
                {SECTIONS.map(({ key, withContact }) => (
                    <section key={key} className="flex flex-col gap-xs">
                        <h2 className="font-display text-xl">{t(`store.privacy.${key}.title`)}</h2>
                        <p className="text-text-secondary">{t(`store.privacy.${key}.body`)}</p>
                        {withContact && (
                            <p className="text-text-secondary">
                                {t('store.privacy.contactLabel')}{' '}
                                <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`} className="underline">
                                    {PRIVACY_CONTACT_EMAIL}
                                </a>
                            </p>
                        )}
                    </section>
                ))}
            </div>
        </div>
    );
};

export default PrivacyPage;
