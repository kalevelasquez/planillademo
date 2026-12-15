import React from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, X } from 'lucide-react';
import { Button } from '../../../components/Button';

export interface TemplateModalProps {
    onClose: () => void;
    onDownload: () => void;
}

/** Modal de la plantilla de importacion (extraido tal cual de la vista anterior). */
export const TemplateModal: React.FC<TemplateModalProps> = ({ onClose, onDownload }) => {
    const { t } = useTranslation();
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-md bg-black/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div
                className="bg-white rounded-lg shadow-modals w-[90vw] md:w-[37.5rem] max-w-full flex flex-col overflow-hidden max-h-[90vh] scale-100 animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header Modal */}
                <div className="flex justify-between items-center px-lg py-md border-b border-border bg-surface/50">
                    <h2 className="text-h2 text-heading flex items-center gap-sm">
                        <Download size={24} className="text-primary" />
                        {t('products.modal_template_title')}
                    </h2>
                    <button
                        onClick={onClose}
                        aria-label={t('inventory.list.actions.close')}
                        className="p-xs text-text-secondary hover:bg-white hover:text-error rounded-sm transition-colors"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Body Modal */}
                <div className="p-lg overflow-y-auto">
                    <p className="text-body text-text-secondary mb-md">
                        {t('products.modal_template_desc')}
                    </p>

                    <ul className="text-body text-text-secondary flex flex-col gap-sm bg-surface p-md rounded-md border border-border mb-lg">
                        <li className="flex gap-sm items-start">
                            <CheckCircle2 size={18} className="text-success shrink-0 mt-[2px]" />
                            <span>{t('products.template_rule_key')}</span>
                        </li>
                        <li className="flex gap-sm items-start">
                            <CheckCircle2 size={18} className="text-success shrink-0 mt-[2px]" />
                            <span>{t('products.template_rule_category')}</span>
                        </li>
                        <li className="flex gap-sm items-start">
                            <AlertCircle size={18} className="text-warning shrink-0 mt-[2px]" />
                            <span>{t('products.template_rule_quarantine')}</span>
                        </li>
                    </ul>

                    <div className="flex justify-end pt-md border-t border-border">
                        <Button onClick={onDownload} className="flex items-center justify-center gap-xs shadow-md">
                            <FileSpreadsheet size={18} />
                            {t('products.btn_download_xlsx')}
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
};
