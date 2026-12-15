import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

const mocks = vi.hoisted(() => ({ getImportHistory: vi.fn(), toast: vi.fn() }));

vi.mock('react-i18next', () => i18nMock());
vi.mock('../../../../services/productService', () => ({
    productService: { getImportHistory: mocks.getImportHistory },
}));
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.toast }) }));

import { ImportSummaryModal, type ImportSummary } from './ImportSummaryModal';
import { TemplateModal } from './TemplateModal';
import { ImportHistoryPanel } from './ImportHistoryPanel';
import { ImportExportMenu } from './ImportExportMenu';

const summary = (over: Partial<ImportSummary> = {}): ImportSummary => ({
    totalRows: 8, successCount: 8, errorCount: 0, errors: [], newCount: 5, updatedCount: 3, versionId: 'V9', ...over,
});

beforeEach(() => { vi.clearAllMocks(); });

describe('ImportSummaryModal', () => {
    it('shows the counters, version and the all-ok message when there are no errors (no quarantine button)', () => {
        render(<ImportSummaryModal summary={summary()} onClose={() => {}} onViewQuarantine={() => {}} />);
        expect(screen.getByText('products.modal_import_title')).toBeInTheDocument();
        expect(screen.getByText('8', { selector: 'span.text-success' })).toBeInTheDocument();
        expect(screen.getByText(/V9/)).toBeInTheDocument();
        expect(screen.getByText('products.import_success_all', { exact: false })).toBeInTheDocument();
        expect(screen.queryByText('products.btn_view_quarantine')).not.toBeInTheDocument();
    });

    it('lists the errors and offers the quarantine shortcut when there are errors', () => {
        const onViewQuarantine = vi.fn();
        render(<ImportSummaryModal summary={summary({ errorCount: 1, errors: ['Fila 2: calibre requerido'] })} onClose={() => {}} onViewQuarantine={onViewQuarantine} />);
        expect(screen.getByText('Fila 2: calibre requerido')).toBeInTheDocument();
        expect(screen.queryByText('products.import_success_all', { exact: false })).not.toBeInTheDocument();
        fireEvent.click(screen.getByText('products.btn_view_quarantine'));
        expect(onViewQuarantine).toHaveBeenCalledTimes(1);
    });

    it('closes from the footer and from the labelled X', () => {
        const onClose = vi.fn();
        render(<ImportSummaryModal summary={summary()} onClose={onClose} onViewQuarantine={() => {}} />);
        fireEvent.click(screen.getByText('products.btn_understand'));
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.actions.close' }));
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('hides the new/updated block when the import reports neither', () => {
        render(<ImportSummaryModal summary={summary({ newCount: undefined, updatedCount: undefined })} onClose={() => {}} onViewQuarantine={() => {}} />);
        expect(screen.queryByText('products.import_rows_new')).not.toBeInTheDocument();
    });
});

describe('TemplateModal', () => {
    it('shows the template rules and fires onDownload / onClose', () => {
        const onDownload = vi.fn();
        const onClose = vi.fn();
        render(<TemplateModal onClose={onClose} onDownload={onDownload} />);
        expect(screen.getByText('products.modal_template_title')).toBeInTheDocument();
        expect(screen.getByText('products.template_rule_quarantine')).toBeInTheDocument();
        fireEvent.click(screen.getByText('products.btn_download_xlsx'));
        expect(onDownload).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', { name: 'inventory.list.actions.close' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe('ImportHistoryPanel', () => {
    const record = {
        id: 'abcdef12-0000', file_name: 'carga_dic.xlsx', row_count: 10, success_count: 9, error_count: 1,
        created_at: '2026-12-10T10:00:00Z', created_by_name: 'Ana Admin', metadata: { new_count: 6, updated_count: 3 },
    };

    it('loads the history of the tenant on mount and renders the records', async () => {
        mocks.getImportHistory.mockResolvedValue([record]);
        render(<ImportHistoryPanel tenantId="t1" />);
        expect(screen.getByText('products.history_loading')).toBeInTheDocument();
        expect((await screen.findAllByText('carga_dic.xlsx')).length).toBeGreaterThan(0);
        expect(mocks.getImportHistory).toHaveBeenCalledWith('t1');
        expect(screen.getAllByText('Ana Admin').length).toBeGreaterThan(0);
        expect(screen.getByText('#ABCDEF12')).toBeInTheDocument();
    });

    it('shows the empty state when there are no imports', async () => {
        mocks.getImportHistory.mockResolvedValue([]);
        render(<ImportHistoryPanel tenantId="t1" />);
        expect(await screen.findByText('products.history_empty')).toBeInTheDocument();
    });

    it('toasts an error when loading fails and refresh reloads', async () => {
        mocks.getImportHistory.mockRejectedValueOnce(new Error('boom')).mockResolvedValue([record]);
        render(<ImportHistoryPanel tenantId="t1" />);
        await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('products.error_loading_history', 'error'));

        fireEvent.click(await screen.findByText(/products\.btn_refresh_history/));
        expect((await screen.findAllByText('carga_dic.xlsx')).length).toBeGreaterThan(0);
        expect(mocks.getImportHistory).toHaveBeenCalledTimes(2);
    });

    it('does not call the service without a tenant', () => {
        render(<ImportHistoryPanel tenantId="" />);
        expect(mocks.getImportHistory).not.toHaveBeenCalled();
    });
});

describe('ImportExportMenu', () => {
    const setup = (over: Partial<React.ComponentProps<typeof ImportExportMenu>> = {}) => {
        const props = {
            isImporting: false, importProgress: { current: 0, total: 0 }, isExporting: false,
            onFileChange: vi.fn(), onExport: vi.fn(), onTemplate: vi.fn(), ...over,
        };
        render(<ImportExportMenu {...props} />);
        return props;
    };
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'inventory.list.actions.importExport' }));

    it('offers import, export and template and routes export/template to the same handlers', () => {
        const props = setup();
        open();
        expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual([
            'products.btn_import', 'products.btn_export_all', 'products.btn_template',
        ]);
        fireEvent.click(screen.getByRole('menuitem', { name: 'products.btn_export_all' }));
        expect(props.onExport).toHaveBeenCalledTimes(1);
        open();
        fireEvent.click(screen.getByRole('menuitem', { name: 'products.btn_template' }));
        expect(props.onTemplate).toHaveBeenCalledTimes(1);
    });

    it('the import item opens the hidden file input, whose change goes to onFileChange', () => {
        const props = setup();
        const input = screen.getByTitle('products.btn_import') as HTMLInputElement;
        const click = vi.spyOn(input, 'click');
        open();
        fireEvent.click(screen.getByRole('menuitem', { name: 'products.btn_import' }));
        expect(click).toHaveBeenCalledTimes(1);
        fireEvent.change(input, { target: { files: [new File(['x'], 'lotes.xlsx')] } });
        expect(props.onFileChange).toHaveBeenCalledTimes(1);
    });

    it('disables the export item while exporting', () => {
        const props = setup({ isExporting: true });
        open();
        fireEvent.click(screen.getByRole('menuitem', { name: 'products.btn_export_all' }));
        expect(props.onExport).not.toHaveBeenCalled();
    });

    it('while importing shows a busy progress button instead of the menu and no file input', () => {
        setup({ isImporting: true, importProgress: { current: 2, total: 4 } });
        expect(screen.queryByRole('button', { name: 'inventory.list.actions.importExport' })).not.toBeInTheDocument();
        expect(screen.getByText('products.importing_progress|current=2,total=4')).toBeInTheDocument();
        expect(screen.queryByTitle('products.btn_import')).not.toBeInTheDocument();
    });
});
