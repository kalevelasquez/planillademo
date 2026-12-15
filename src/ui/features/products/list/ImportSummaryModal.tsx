import React from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

/** Resultado de una importacion de Excel (CA3/CA4). */
export interface ImportSummary {
    totalRows: number;
    successCount: number;
    errorCount: number;
    errors: string[];
    newCount?: number;
    updatedCount?: number;
    versionId?: string;
}

export interface ImportSummaryModalProps {
    summary: ImportSummary;
    onClose: () => void;
    onViewQuarantine: () => void;
}

/** Modal de resumen post-importacion (extraido tal cual de la vista anterior). */
export const ImportSummaryModal: React.FC<ImportSummaryModalProps> = ({ summary, onClose, onViewQuarantine }) => {
    const { t } = useTranslation();
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-md bg-black/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div
                className="bg-white rounded-xl shadow-modals w-[90vw] md:w-[35rem] max-w-full flex flex-col overflow-hidden max-h-[85vh] animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex justify-between items-center px-lg py-md border-b border-border bg-surface/50">
                    <div className="flex items-center gap-sm">
                        {summary.errorCount === 0
                            ? <CheckCircle2 size={22} className="text-success" />
                            : <AlertCircle size={22} className="text-warning" />}
                        <h2 className="text-h2 text-heading">{t('products.modal_import_title')}</h2>
                        {summary.versionId && (
                            <span className="text-[10px] font-mono bg-primary/10 text-primary px-2 py-0.5 rounded border border-primary/20">
                                {t('products.modal_import_version')} #{summary.versionId}
                            </span>
                        )}
                    </div>
                    <button
                        onClick={onClose}
                        aria-label={t('inventory.list.actions.close')}
                        className="p-xs text-text-secondary hover:bg-white hover:text-error rounded-sm transition-colors"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Cuerpo */}
                <div className="p-lg overflow-y-auto flex flex-col gap-md">
                    {/* Metricas */}
                    <div className="grid grid-cols-3 gap-sm">
                        <div className="flex flex-col items-center p-sm bg-surface rounded-lg border border-border">
                            <span className="text-[11px] uppercase tracking-wider text-text-secondary font-semibold mb-1">{t('products.import_rows_total')}</span>
                            <span className="text-2xl font-display font-bold text-heading">{summary.totalRows}</span>
                        </div>
                        <div className="flex flex-col items-center p-sm bg-success/5 rounded-lg border border-success/20">
                            <span className="text-[11px] uppercase tracking-wider text-success font-semibold mb-1">{t('products.import_rows_synced')}</span>
                            <span className="text-2xl font-display font-bold text-success">{summary.successCount}</span>
                        </div>
                        <div className="flex flex-col items-center p-sm bg-error/5 rounded-lg border border-error/20">
                            <span className="text-[11px] uppercase tracking-wider text-error font-semibold mb-1">{t('products.import_rows_errors')}</span>
                            <span className="text-2xl font-display font-bold text-error">{summary.errorCount}</span>
                        </div>
                    </div>

                    {/* Resumen de cambios (US-INV-02 CA1) */}
                    {(summary.newCount !== undefined || summary.updatedCount !== undefined) && (
                        <div className="flex gap-md py-sm px-md bg-surface border border-dashed border-border rounded-lg justify-center">
                            <div className="text-center">
                                <div className="text-[10px] text-text-secondary uppercase font-bold">{t('products.import_rows_new')}</div>
                                <div className="text-lg font-bold text-heading">{summary.newCount || 0}</div>
                            </div>
                            <div className="w-[1px] bg-border my-1"></div>
                            <div className="text-center">
                                <div className="text-[10px] text-text-secondary uppercase font-bold">{t('products.import_rows_updated')}</div>
                                <div className="text-lg font-bold text-heading">{summary.updatedCount || 0}</div>
                            </div>
                        </div>
                    )}

                    {/* Errores detallados (CA4) */}
                    {summary.errors.length > 0 && (
                        <div className="flex flex-col gap-xs">
                            <p className="text-caption font-semibold text-error flex items-center gap-1">
                                <AlertCircle size={14} />
                                {t('products.quarantine_notice', { count: summary.errorCount })}
                            </p>
                            <div className="max-h-48 overflow-y-auto flex flex-col gap-1 pr-1">
                                {summary.errors.map((err, i) => (
                                    <div key={i} className="text-[12px] text-error/80 bg-error/5 border border-error/15 rounded px-sm py-1">
                                        {err}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {summary.errorCount === 0 && (
                        <p className="text-body text-success text-center font-medium">
                            ✅ {t('products.import_success_all')}
                        </p>
                    )}
                </div>

                {/* Footer */}
                <div className="px-lg py-md border-t border-border flex justify-end gap-sm">
                    {summary.errorCount > 0 && (
                        <button
                            onClick={onViewQuarantine}
                            className="px-md py-sm text-caption font-semibold text-warning-dark border border-warning/40 rounded-lg hover:bg-warning/5 transition-colors"
                        >
                            {t('products.btn_view_quarantine')}
                        </button>
                    )}
                    <button
                        onClick={onClose}
                        className="px-md py-sm text-caption font-semibold bg-primary text-white rounded-lg hover:bg-primary/90 transition-colors"
                    >
                        {t('products.btn_understand')}
                    </button>
                </div>
            </div>
        </div>
    );
};
