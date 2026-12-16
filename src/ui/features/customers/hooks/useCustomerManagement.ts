import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../../../store/authStore';
import { useCustomerStore } from '../../../../store/customerStore';
import { customerService, isValidCustomerEmail, normalizeCustomerEmail, type Customer } from '../../../../services/customerService';
import { tenantService, type Profile } from '../../../../services/tenantService';
import { formatPhoneForDB, formatPhoneForInput } from '../../../../utils/phoneUtils';
import { MESSAGES } from '../../../../config/constants';
import { useToast } from '../../../../context/ToastContext';
import { usePermissions } from '../../../../hooks/usePermissions';
import { Logger } from '../../../../utils/logger';

export interface CustomerFormData {
    id?: string;
    businessName: string;
    contactName: string;
    phone: string;
    email: string;
    address: string;
    department: string;
    municipality: string;
    identificationNumber: string;
    internalCode: string;
    notes: string;
    status: 'activo' | 'inactivo';
    price_type: 'empleado' | 'cliente' | 'mayoreo';
    assigned_seller_id: string;
}

export interface UseCustomerManagementReturn {
    // 1. Estado de Formulario y Modal
    formData: CustomerFormData;
    isModalOpen: boolean;
    isSubmitting: boolean;
    error: string | null;

    // 2. Controladores de Estado Ligero (UI)
    updateField: (field: keyof CustomerFormData, value: string) => void;
    openCreateModal: () => void;
    openEditModal: (customer: Customer) => void;
    closeModal: () => void;

    // 3. Operaciones Hacia el Servidor
    handleSaveCustomer: (e: React.SyntheticEvent) => Promise<void>;
    handleDeleteCustomer: (customerId: string) => Promise<void>; // Stub preparado para V2
    /** Resuelve `true` si se asigno y `false` si fallo (ya mostro el toast); la lista de clientes ignora el valor. */
    handleAssignSeller: (customerId: string, sellerId: string) => Promise<boolean>;

    // 4. Vendedores
    sellers: Profile[];
    isAssigningSeller: string | null;
}

export interface UseCustomerManagementOptions {
    /** Se llama tras guardar (crear/editar) o asignar vendedor con éxito; el store ya está actualizado. */
    onCustomerChanged?: () => void;
}

/**
 * @hook useCustomerManagement
 * Envoltura lógica interactiva para el directorio de clientes.
 */
export const useCustomerManagement = ({ onCustomerChanged }: UseCustomerManagementOptions = {}): UseCustomerManagementReturn => {
    const { t } = useTranslation();
    const { profile } = useAuthStore();
    const { addCustomer, updateCustomer } = useCustomerStore();
    const { showToast } = useToast();
    const { canAssignSeller } = usePermissions();

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [sellers, setSellers] = useState<Profile[]>([]);
    const [isAssigningSeller, setIsAssigningSeller] = useState<string | null>(null);

    const [formData, setFormData] = useState<CustomerFormData>({
        businessName: '',
        contactName: '',
        phone: '',
        email: '',
        address: '',
        department: '',
        municipality: '',
        identificationNumber: '',
        internalCode: '',
        notes: '',
        status: 'activo',
        price_type: 'cliente',
        assigned_seller_id: '',
    });

    // Cargar vendedores si el usuario tiene permisos
    useEffect(() => {
        if (profile?.tenant_id && canAssignSeller) {
            tenantService.getTenantEmployees(profile.tenant_id)
                .then(emps => setSellers(emps))
                .catch(err => console.error('Error fetching sellers', err));
        }
    }, [profile?.tenant_id, profile?.role]);

    const updateField = (field: keyof CustomerFormData, value: string) => {
        setFormData((prev) => ({ ...prev, [field]: value }));
    };

    const clearInputs = () => {
        setFormData({
            businessName: '',
            contactName: '',
            phone: '',
            email: '',
            address: '',
            department: '',
            municipality: '',
            identificationNumber: '',
            internalCode: '',
            notes: '',
            status: 'activo',
            price_type: 'cliente',
            assigned_seller_id: ''
        });
    };

    const openCreateModal = () => {
        clearInputs();
        setError(null);
        setIsModalOpen(true);
    };

    const openEditModal = (customer: Customer) => {
        setFormData({
            id: customer.id,
            businessName: customer.business_name,
            contactName: customer.contact_name || '',
            phone: formatPhoneForInput(customer.phone),
            email: customer.email || '',
            address: customer.address || '',
            department: customer.department || '',
            municipality: customer.municipality || '',
            identificationNumber: customer.identification_number || '',
            internalCode: customer.internal_code || '',
            notes: customer.notes || '',
            status: customer.status || 'activo',
            price_type: customer.price_type || 'cliente',
            assigned_seller_id: customer.assigned_seller_id || '',
        });
        setError(null);
        setIsModalOpen(true);
        console.log('[useCustomerManagement] Editar open:', customer.id);
    };

    const closeModal = () => {
        setIsModalOpen(false);
    };

    const handleSaveCustomer = async (e: React.SyntheticEvent) => {
        e.preventDefault();
        if (isSubmitting) return;

        if (!profile?.tenant_id) {
            setError(MESSAGES.ERROR.NO_TENANT);
            return;
        }

        const normalizedEmail = normalizeCustomerEmail(formData.email);
        if (normalizedEmail !== null && !isValidCustomerEmail(normalizedEmail)) {
            setError(t('customers.error_email_invalid'));
            return;
        }

        const normalizedPhone = formatPhoneForDB(formData.phone);

        const dataToSubmit = {
            tenant_id: profile.tenant_id,
            business_name: formData.businessName,
            contact_name: formData.contactName || null,
            phone: normalizedPhone,
            email: normalizedEmail,
            address: formData.address || null,
            department: formData.department || null,
            municipality: formData.municipality || null,
            identification_number: formData.identificationNumber || null,
            internal_code: formData.internalCode || null,
            notes: formData.notes || null,
            status: formData.status,
            price_type: formData.price_type,
            assigned_seller_id: formData.assigned_seller_id || null,
        };

        setError(null);
        setIsSubmitting(true);

        try {
            if (formData.id) {
                const updated = await customerService.updateCustomer(formData.id, dataToSubmit);
                updateCustomer(formData.id, updated);
                showToast(t('customers.toast_updated'), 'success');
            } else {
                const newCustomer = await customerService.createCustomer(dataToSubmit);
                addCustomer(newCustomer);
                showToast(t('customers.toast_created'), 'success');
            }
            setIsModalOpen(false);
            clearInputs();
            onCustomerChanged?.();
        } catch (err: unknown) {
            Logger.error('Error al guardar/actualizar cliente', { action: formData.id ? 'updateCustomer' : 'createCustomer', customerId: formData.id }, err);
            const msg = err instanceof Error ? err.message : MESSAGES.ERROR.CUSTOMER_SAVE;
            setError(msg);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDeleteCustomer = async (customerId: string) => {
        // TODO: Soft-delete con modal de confirmación
        console.log('[useCustomerManagement] Eliminar cliente:', customerId);
    };

    const handleAssignSeller = async (customerId: string, sellerId: string) => {
        if (isAssigningSeller) return false;
        setIsAssigningSeller(customerId);
        try {
            const finalSellerId = sellerId === 'unassigned' ? null : sellerId;
            await customerService.updateCustomerSeller(customerId, finalSellerId);
            updateCustomer(customerId, { assigned_seller_id: finalSellerId });
            showToast(t('customers.toast_seller_assigned'), 'success');
            onCustomerChanged?.();
            return true;
        } catch (err: any) {
            Logger.error('Error al asignar vendedor a cliente', { customerId, sellerId }, err);
            showToast(t('customers.toast_seller_error'), 'error');
            return false;
        } finally {
            setIsAssigningSeller(null);
        }
    };

    return {
        formData,
        isModalOpen,
        isSubmitting,
        error,
        updateField,
        openCreateModal,
        openEditModal,
        closeModal,
        handleSaveCustomer,
        handleDeleteCustomer,
        handleAssignSeller,
        sellers: sellers.map(s => ({
            ...s,
            // Normalizar role a string para la UI legado pero mantener roles como array internamente
            role: Array.isArray(s.role) ? s.role[0] : s.role
        })),
        isAssigningSeller,
    };
};
