import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { ConsentRow } from '../../../../services/whatsappConsentService';

vi.mock('react-i18next', () => i18nMock());

const perm: { current: { can_edit: boolean } | null } = { current: { can_edit: true } };
vi.mock('../../../../hooks/usePermission', () => ({ usePermission: () => perm.current }));

const showToast = vi.fn();
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast }) }));

const listCustomerConsents = vi.fn();
const setCustomerConsent = vi.fn();
vi.mock('../../../../services/whatsappConsentService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/whatsappConsentService')>()),
    listCustomerConsents: (...a: unknown[]) => listCustomerConsents(...a),
    setCustomerConsent: (...a: unknown[]) => setCustomerConsent(...a),
}));

import { WhatsappConsentError } from '../../../../services/whatsappConsentService';
import { ProfileWhatsappConsent } from './ProfileWhatsappConsent';

const row = (over: Partial<ConsentRow>): ConsentRow => ({
    id: 'r', customerId: 'cust-1', category: 'marketing', status: 'opted_in', source: 'staff', note: null,
    createdAt: '2026-12-10T10:00:00Z', ...over,
});

describe('ProfileWhatsappConsent', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        perm.current = { can_edit: true };
        listCustomerConsents.mockResolvedValue([]);
        setCustomerConsent.mockResolvedValue(undefined);
    });

    it('sin registros muestra "sin registro" para ambas categorias', async () => {
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.none')).toBeInTheDocument());
        expect(listCustomerConsents).toHaveBeenCalledWith('cust-1');
        // Sin fila de utility se presenta como minimal (no "sin registro").
        expect(screen.getByText('customerProfile.consent.status.minimal')).toBeInTheDocument();
    });

    it('utility con fila minimal muestra el badge minimal (distinto de opted_in/opted_out)', async () => {
        listCustomerConsents.mockResolvedValue([row({ id: 'm1', category: 'utility', status: 'minimal' })]);
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.minimal')).toBeInTheDocument());
        expect(screen.queryByText('customerProfile.consent.status.opted_in')).not.toBeInTheDocument();
        expect(screen.queryByText('customerProfile.consent.status.opted_out')).not.toBeInTheDocument();
    });

    it('el staff puede fijar "solo avisos clave" (minimal) solo en la categoria utility', async () => {
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.none')).toBeInTheDocument());
        const buttons = screen.getAllByRole('button', { name: 'customerProfile.consent.actions.minimal' });
        expect(buttons).toHaveLength(1);
        fireEvent.click(buttons[0]);
        fireEvent.change(screen.getByLabelText('customerProfile.consent.modal.noteLabel'), { target: { value: 'Pidió pocos avisos' } });
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.consent.modal.confirm' }));
        await waitFor(() => expect(setCustomerConsent).toHaveBeenCalledWith({
            customerId: 'cust-1', category: 'utility', status: 'minimal', note: 'Pidió pocos avisos',
        }));
    });

    it('un cliente minimal se pasa a "todos los avisos" con la accion de aceptacion de utility', async () => {
        listCustomerConsents.mockResolvedValue([row({ id: 'm1', category: 'utility', status: 'minimal' })]);
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.minimal')).toBeInTheDocument());
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.consent.actions.optIn' })[1]);
        fireEvent.change(screen.getByLabelText('customerProfile.consent.modal.noteLabel'), { target: { value: 'Pidió todos los avisos' } });
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.consent.modal.confirm' }));
        await waitFor(() => expect(setCustomerConsent).toHaveBeenCalledWith({
            customerId: 'cust-1', category: 'utility', status: 'opted_in', note: 'Pidió todos los avisos',
        }));
    });

    it('muestra el estado vigente por categoria (mas reciente gana)', async () => {
        listCustomerConsents.mockResolvedValue([
            row({ id: 'a', category: 'marketing', status: 'opted_out', createdAt: '2026-12-11T10:00:00Z', source: 'chat' }),
            row({ id: 'b', category: 'marketing', status: 'opted_in', createdAt: '2026-12-01T10:00:00Z' }),
            row({ id: 'c', category: 'utility', status: 'opted_in' }),
        ]);
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.opted_out')).toBeInTheDocument());
        expect(screen.getByText('customerProfile.consent.status.opted_in')).toBeInTheDocument();
        expect(screen.queryByText('customerProfile.consent.status.none')).not.toBeInTheDocument();
    });

    it('historial: como mucho las ultimas 5 entradas', async () => {
        listCustomerConsents.mockResolvedValue(
            Array.from({ length: 8 }, (_, i) => row({ id: `h${i}`, createdAt: `2026-12-${String(20 - i).padStart(2, '0')}T10:00:00Z` })),
        );
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getAllByTestId('consent-history-item')).toHaveLength(5));
    });

    it('sin permiso de edicion no hay acciones', async () => {
        perm.current = { can_edit: false };
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.none')).toBeInTheDocument());
        expect(screen.queryByRole('button', { name: /customerProfile\.consent\.actions/ })).not.toBeInTheDocument();
    });

    it('permiso aun no resuelto (null) tampoco muestra acciones', async () => {
        perm.current = null;
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.none')).toBeInTheDocument());
        expect(screen.queryByRole('button', { name: /customerProfile\.consent\.actions/ })).not.toBeInTheDocument();
    });

    it('registrar aceptacion de marketing exige nota: vacia -> error y no llama al servicio', async () => {
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.none')).toBeInTheDocument());
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.consent.actions.optIn' })[0]);
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.consent.modal.confirm' }));
        await waitFor(() => expect(screen.getByText('customerProfile.consent.modal.noteRequired')).toBeInTheDocument());
        expect(setCustomerConsent).not.toHaveBeenCalled();
    });

    it('con nota valida llama al servicio, recarga y avisa', async () => {
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.none')).toBeInTheDocument());
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.consent.actions.optOut' })[1]);
        fireEvent.change(screen.getByLabelText('customerProfile.consent.modal.noteLabel'), { target: { value: 'Lo pidió por teléfono' } });
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.consent.modal.confirm' }));
        await waitFor(() => expect(setCustomerConsent).toHaveBeenCalledWith({
            customerId: 'cust-1', category: 'utility', status: 'opted_out', note: 'Lo pidió por teléfono',
        }));
        await waitFor(() => expect(showToast).toHaveBeenCalledWith('customerProfile.consent.toast.saved', 'success'));
        await waitFor(() => expect(listCustomerConsents).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.queryByLabelText('customerProfile.consent.modal.noteLabel')).not.toBeInTheDocument());
    });

    it('error del servicio -> toast de error con la key mapeada y el modal sigue abierto', async () => {
        setCustomerConsent.mockRejectedValue(new WhatsappConsentError('customerProfile.consent.errors.forbidden'));
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByText('customerProfile.consent.status.none')).toBeInTheDocument());
        fireEvent.click(screen.getAllByRole('button', { name: 'customerProfile.consent.actions.optIn' })[0]);
        fireEvent.change(screen.getByLabelText('customerProfile.consent.modal.noteLabel'), { target: { value: 'nota valida' } });
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.consent.modal.confirm' }));
        await waitFor(() => expect(showToast).toHaveBeenCalledWith('customerProfile.consent.errors.forbidden', 'error'));
        expect(screen.getByLabelText('customerProfile.consent.modal.noteLabel')).toBeInTheDocument();
    });

    it('error al cargar -> reintento disponible', async () => {
        listCustomerConsents.mockRejectedValueOnce(new Error('x'));
        render(<ProfileWhatsappConsent customerId="cust-1" />);
        await waitFor(() => expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument());
    });
});
