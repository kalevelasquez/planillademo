import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Download, FileSpreadsheet, FileUp, UploadCloud } from 'lucide-react';
import { Button } from '../../../components/Button';
import { RowActionsMenu, type MenuItem } from '../../../components/RowActionsMenu';

export interface ImportExportMenuProps {
    isImporting: boolean;
    importProgress: { current: number; total: number };
    isExporting: boolean;
    onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onExport: () => void;
    onTemplate: () => void;
}

/**
 * Menu unico "Importar o exportar": importar Excel, exportar todo, descargar plantilla. Reusa los mismos
 * handlers de siempre; el input de archivo queda oculto y el item "Importar" lo abre.
 */
export const ImportExportMenu: React.FC<ImportExportMenuProps> = ({
    isImporting, importProgress, isExporting, onFileChange, onExport, onTemplate,
}) => {
    const { t } = useTranslation();
    const fileRef = useRef<HTMLInputElement>(null);

    if (isImporting) {
        return (
            <Button
                isLoading
                progress={importProgress.total > 0 ? (importProgress.current / importProgress.total) * 100 : 0}
                loadingMessage={t('loading_sync')}
                title={t('products.importing_progress', { current: importProgress.current, total: importProgress.total })}
                variant="secondary"
            >
                <UploadCloud size={18} />
            </Button>
        );
    }

    const items: MenuItem[] = [
        { id: 'import', label: t('products.btn_import'), icon: <UploadCloud size={16} /> },
        { id: 'export', label: t('products.btn_export_all'), icon: <Download size={16} />, disabled: isExporting },
        { id: 'template', label: t('products.btn_template'), icon: <FileSpreadsheet size={16} /> },
    ];

    const onSelect = (id: string) => {
        if (id === 'import') fileRef.current?.click();
        else if (id === 'export') onExport();
        else if (id === 'template') onTemplate();
    };

    return (
        <>
            <RowActionsMenu
                items={items}
                onSelect={onSelect}
                triggerLabel={t('inventory.list.actions.importExport')}
                triggerContent={
                    <>
                        <FileUp size={16} aria-hidden="true" />
                        <span>{t('inventory.list.actions.importExport')}</span>
                        <ChevronDown size={14} aria-hidden="true" />
                    </>
                }
            />
            <input
                ref={fileRef}
                type="file"
                accept=".xlsx, .xls, .csv"
                title={t('products.btn_import')}
                className="hidden"
                onChange={onFileChange}
            />
        </>
    );
};
