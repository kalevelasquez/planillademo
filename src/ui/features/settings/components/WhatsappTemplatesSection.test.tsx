import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { WhatsappTemplate } from '../../../../services/whatsappTemplateService';

vi.mock('react-i18next', () => i18nMock());

const showToast = vi.fn();
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast }) }));

const listWhatsappTemplates = vi.fn();
const upsertWhatsappTemplate = vi.fn();
vi.mock('../../../../services/whatsappTemplateService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/whatsappTemplateService')>()),
    listWhatsappTemplates: (...a: unknown[]) => listWhatsappTemplates(...a),
    upsertWhatsappTemplate: (...a: unknown[]) => upsertWhatsappTemplate(...a),
}));

import { WhatsappTemplateError } from '../../../../services/whatsappTemplateService';
import { WhatsappTemplatesSection } from './WhatsappTemplatesSection';

const saved: WhatsappTemplate = {
    id: 't1', eventType: 'order_status', templateName: 'estado_pedido', languageCode: 'es', category: 'utility',
    paramKeys: ['business_name', 'order_number', 'status_label'], enabled: false,
};

const rowFor = (event: string) => screen.getByTestId(`wa-template-${event}`);
const inRow = (event: string, text: string) => {
    const el = rowFor(event);
    return { el, text };
};

describe('WhatsappTemplatesSection', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        listWhatsappTemplates.mockResolvedValue([saved]);
        upsertWhatsappTemplate.mockImplementation(async (i: { eventType: string }) => ({ ...saved, eventType: i.eventType }));
    });

    it('muestra una fila por evento, cargando la configuracion guardada', async () => {
        render(<WhatsappTemplatesSection />);
        await waitFor(() => expect(rowFor('order_status')).toBeInTheDocument());
        expect(rowFor('repurchase_reminder')).toBeInTheDocument();
        expect(screen.getByDisplayValue('estado_pedido')).toBeInTheDocument();
        expect(inRow('order_status', '').el.querySelector('input[type="checkbox"]')).not.toBeChecked();
    });

    it('guardar envia nombre, idioma, claves en orden y enabled', async () => {
        render(<WhatsappTemplatesSection />);
        await waitFor(() => expect(rowFor('order_status')).toBeInTheDocument());
        const row = rowFor('order_status');
        const name = row.querySelector('input[type="text"]') as HTMLInputElement;
        fireEvent.change(name, { target: { value: 'estado_pedido_v2' } });
        fireEvent.click(row.querySelector('input[type="checkbox"]') as HTMLInputElement);
        fireEvent.click(row.querySelector('button[type="submit"]') as HTMLButtonElement);
        await waitFor(() => expect(upsertWhatsappTemplate).toHaveBeenCalledWith({
            eventType: 'order_status', name: 'estado_pedido_v2', language: 'es',
            paramKeys: ['business_name', 'order_number', 'status_label'], enabled: true,
        }));
        await waitFor(() => expect(showToast).toHaveBeenCalledWith('settings.whatsappTemplates.saved', 'success'));
    });

    it('reordenar variables: el orden elegido es el que se envia', async () => {
        render(<WhatsappTemplatesSection />);
        await waitFor(() => expect(rowFor('order_status')).toBeInTheDocument());
        const row = rowFor('order_status');
        const selects = row.querySelectorAll('select[data-param]');
        expect(selects).toHaveLength(3);
        // intercambia la 1ra y la 3ra: status_label, order_number, business_name
        fireEvent.change(selects[0], { target: { value: 'status_label' } });
        fireEvent.change(selects[2], { target: { value: 'business_name' } });
        fireEvent.click(row.querySelector('button[type="submit"]') as HTMLButtonElement);
        await waitFor(() => expect(upsertWhatsappTemplate).toHaveBeenCalledWith(
            expect.objectContaining({ paramKeys: ['status_label', 'order_number', 'business_name'] }),
        ));
    });

    it('variables repetidas -> error y no guarda', async () => {
        render(<WhatsappTemplatesSection />);
        await waitFor(() => expect(rowFor('order_status')).toBeInTheDocument());
        const row = rowFor('order_status');
        fireEvent.change(row.querySelectorAll('select[data-param]')[0], { target: { value: 'order_number' } });
        fireEvent.click(row.querySelector('button[type="submit"]') as HTMLButtonElement);
        await waitFor(() => expect(screen.getByText('settings.whatsappTemplates.errors.duplicateKeys')).toBeInTheDocument());
        expect(upsertWhatsappTemplate).not.toHaveBeenCalled();
    });

    it('nombre invalido -> error en el campo y no llama al servicio', async () => {
        render(<WhatsappTemplatesSection />);
        await waitFor(() => expect(rowFor('order_status')).toBeInTheDocument());
        const row = rowFor('order_status');
        fireEvent.change(row.querySelector('input[type="text"]') as HTMLInputElement, { target: { value: 'Estado Pedido' } });
        fireEvent.click(row.querySelector('button[type="submit"]') as HTMLButtonElement);
        await waitFor(() => expect(screen.getByText('settings.whatsappTemplates.errors.invalidName')).toBeInTheDocument());
        expect(upsertWhatsappTemplate).not.toHaveBeenCalled();
    });

    it('error del servidor -> toast con la key mapeada', async () => {
        upsertWhatsappTemplate.mockRejectedValue(new WhatsappTemplateError('settings.whatsappTemplates.errors.adminOnly'));
        render(<WhatsappTemplatesSection />);
        await waitFor(() => expect(rowFor('order_status')).toBeInTheDocument());
        fireEvent.click(rowFor('order_status').querySelector('button[type="submit"]') as HTMLButtonElement);
        await waitFor(() => expect(showToast).toHaveBeenCalledWith('settings.whatsappTemplates.errors.adminOnly', 'error'));
    });

    it('fallo al cargar -> mensaje de error (sin filas)', async () => {
        listWhatsappTemplates.mockRejectedValue(new WhatsappTemplateError('settings.whatsappTemplates.errors.adminOnly'));
        render(<WhatsappTemplatesSection />);
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('settings.whatsappTemplates.errors.adminOnly'));
        expect(screen.queryByTestId('wa-template-order_status')).not.toBeInTheDocument();
    });
});
