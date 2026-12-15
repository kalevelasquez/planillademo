import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import { productService, type InventoryImportRecord } from '../../../../services/productService';
import { useToast } from '../../../../context/ToastContext';

export interface ImportHistoryPanelProps {
    tenantId: string;
}

/** Historial de importaciones (CA8): carga al montar (la vista solo lo monta en la pestana Importaciones). */
export const ImportHistoryPanel: React.FC<ImportHistoryPanelProps> = ({ tenantId }) => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const toastRef = useRef(showToast);
    useEffect(() => { toastRef.current = showToast; }, [showToast]);
    const [records, setRecords] = useState<InventoryImportRecord[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    // Sin setState sincrono: todo setState ocurre tras el await.
    const load = useCallback(async () => {
        if (!tenantId) return;
        try {
            setRecords(await productService.getImportHistory(tenantId));
        } catch (err) {
            console.error('Error cargando historial de importaciones:', err);
            toastRef.current(t('products.error_loading_history'), 'error');
        } finally {
            setIsLoading(false);
        }
    }, [tenantId, t]);

    useEffect(() => { void load(); }, [load]);

    const refresh = () => { setIsLoading(true); void load(); };

    return (
        <div className="bg-white rounded-lg shadow-cards border border-border mt-0 relative z-0 animate-in fade-in duration-300">
            <div className="flex items-center justify-between px-lg py-md border-b border-border">
                <div>
                    <h2 className="text-h3 font-semibold text-heading flex items-center gap-sm">
                        <History size={18} className="text-primary" />
                        {t('products.history_title')}
                    </h2>
                    <p className="text-caption text-text-secondary mt-1">{t('products.history_desc')}</p>
                </div>
                <button
                    onClick={refresh}
                    disabled={isLoading}
                    className="text-caption text-primary hover:underline disabled:opacity-50 flex items-center gap-1"
                >
                    {isLoading ? t('common.loading') : `↻ ${t('products.btn_refresh_history')}`}
                </button>
            </div>

            {isLoading ? (
                <div className="p-xl flex items-center justify-center gap-sm text-text-secondary">
                    <div className="w-6 h-6 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
                    <span className="text-caption">{t('products.history_loading')}</span>
                </div>
            ) : records.length === 0 ? (
                <div className="p-xl text-center">
                    <History size={40} className="mx-auto text-text-secondary/20 mb-sm" />
                    <p className="text-body text-text-secondary">{t('products.history_empty')}</p>
                </div>
            ) : (
                <>
                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="bg-surface border-b border-border text-caption text-text-secondary uppercase tracking-wider">
                                    <th className="px-lg py-sm font-semibold">{t('products.history_table_version')}</th>
                                    <th className="px-lg py-sm font-semibold">{t('products.history_table_date')}</th>
                                    <th className="px-lg py-sm font-semibold">{t('products.history_table_user')}</th>
                                    <th className="px-lg py-sm font-semibold">{t('products.history_table_file')}</th>
                                    <th className="px-lg py-sm font-semibold">{t('products.history_table_summary')}</th>
                                    <th className="px-lg py-sm font-semibold text-center text-error">{t('products.history_table_errors')}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border/50">
                                {records.map(record => (
                                    <tr key={record.id} className="hover:bg-surface/50 transition-colors">
                                        <td className="px-lg py-sm">
                                            <span className="font-mono text-[10px] bg-primary/5 text-primary border border-primary/10 px-1.5 py-0.5 rounded">
                                                #{record.id.substring(0, 8).toUpperCase()}
                                            </span>
                                        </td>
                                        <td className="px-lg py-sm text-caption text-text-secondary whitespace-nowrap">
                                            {new Date(record.created_at).toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'short' })}
                                        </td>
                                        <td className="px-lg py-sm text-sm text-heading">{record.created_by_name}</td>
                                        <td className="px-lg py-sm max-w-[11.25rem]">
                                            <span className="text-xs font-mono text-primary truncate block" title={record.file_name}>
                                                {record.file_name}
                                            </span>
                                        </td>
                                        <td className="px-lg py-sm">
                                            <div className="flex flex-col gap-0.5">
                                                <div className="text-[10px] text-text-secondary flex justify-between gap-2">
                                                    <span>{t('products.import_rows_new')}:</span>
                                                    <span className="font-bold text-heading">{record.metadata?.new_count || 0}</span>
                                                </div>
                                                <div className="text-[10px] text-text-secondary flex justify-between gap-2">
                                                    <span>{t('products.import_rows_updated')}:</span>
                                                    <span className="font-bold text-heading">{record.metadata?.updated_count || 0}</span>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-lg py-sm text-center">
                                            <span className={`font-semibold ${record.error_count > 0 ? 'text-error' : 'text-text-secondary'}`}>
                                                {record.error_count}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="md:hidden flex flex-col divide-y divide-border/50">
                        {records.map(record => (
                            <div key={record.id} className="px-md py-sm flex flex-col gap-xs">
                                <div className="flex justify-between items-start">
                                    <span className="font-mono text-[11px] text-primary truncate max-w-[60%]" title={record.file_name}>
                                        {record.file_name}
                                    </span>
                                    <span className="text-[10px] text-text-secondary whitespace-nowrap">
                                        {new Date(record.created_at).toLocaleDateString('es-GT')}
                                    </span>
                                </div>
                                <div className="text-caption text-text-secondary">{record.created_by_name}</div>
                                <div className="flex gap-md text-caption mt-1">
                                    <span className="text-text-secondary">{t('inventory.list.importHistory.tableLabel')}: <strong>{record.row_count}</strong></span>
                                    <span className="text-success">✓ {record.success_count}</span>
                                    <span className={record.error_count > 0 ? 'text-error' : 'text-text-secondary'}>
                                        ✗ {record.error_count}
                                    </span>
                                </div>
                            </div>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
};
