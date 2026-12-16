import React from 'react';
import { useTranslation } from 'react-i18next';
import { X, Building, User, Search, Tag, MapPin, Mail, SlidersHorizontal } from 'lucide-react';
import { Button } from '../../../components/Button';
import { InputField } from '../../../components/InputField';
import type { Profile } from '../../../../services/tenantService';
import type { CustomerFormData, UseCustomerManagementReturn } from '../hooks/useCustomerManagement';
import { LinkedBadge } from './CustomerLinkControls';

type FormHookSlice = Pick<UseCustomerManagementReturn, 'isSubmitting' | 'error' | 'updateField' | 'closeModal' | 'handleSaveCustomer'>;

interface CustomerFormModalProps extends FormHookSlice {
    isOpen: boolean;
    formData: CustomerFormData;
    sellers: Profile[];
    canAssignSeller: boolean;
    /** `linked_at` de la ficha editada: si existe se muestra el indicador de solo lectura "Vinculado". */
    linkedAt?: string | null;
}

/**
 * Modal crear/editar cliente. Presentacional: recibe el estado y los handlers de
 * `useCustomerManagement` (lo comparten la lista de Clientes y el perfil del cliente).
 */
export const CustomerFormModal: React.FC<CustomerFormModalProps> = ({
    isOpen, formData, isSubmitting, error, updateField, closeModal, handleSaveCustomer, sellers, canAssignSeller, linkedAt,
}) => {
    const { t } = useTranslation();
    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-md bg-black/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div
                className="bg-white rounded-xl shadow-modals w-[95vw] md:w-[700px] max-w-full flex flex-col overflow-hidden max-h-[90vh] animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex justify-between items-center px-lg py-6 border-b border-border bg-surface/50">
                    <div className="flex items-center gap-4">
                        <div className="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center text-primary shadow-sm">
                            <Building size={20} />
                        </div>
                        <div className="flex flex-col">
                            <h2 className="text-xl font-bold text-heading leading-tight">
                                {formData.id ? t('customers.modal_title_edit') : t('customers.modal_title_create')}
                            </h2>
                            <p className="text-xs text-text-secondary">
                                {formData.id ? t('customers.modal_subtitle_edit') : t('customers.modal_subtitle_create')}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <LinkedBadge linkedAt={linkedAt} />
                        <button
                            onClick={closeModal}
                            className="p-xs text-text-secondary hover:bg-white hover:text-error rounded-sm transition-colors"
                        >
                            <X size={20} />
                        </button>
                    </div>
                </div>

                <form onSubmit={handleSaveCustomer} className="flex flex-col flex-1 min-h-0 min-w-0">
                    <div className="p-lg flex flex-col gap-8 overflow-y-auto custom-scrollbar">

                        {/* —— Sección 1: Identificación y Empresa —— */}
                        <section className="flex flex-col gap-4">
                            <div className="flex items-center gap-2 pb-1 border-b border-border/50">
                                <Tag size={14} className="text-primary" />
                                <h3 className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">{t('customers.modal_section_identification')}</h3>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <InputField
                                    id="customer-business-name"
                                    label={t('customers.input_business_name')}
                                    placeholder={t('customers.input_business_name_placeholder')}
                                    icon={<Building size={18} />}
                                    value={formData.businessName}
                                    onChange={(e) => updateField('businessName', e.target.value)}
                                    required
                                    className="sm:col-span-2"
                                />
                                <InputField
                                    id="customer-internal-code"
                                    label={t('customers.input_internal_code')}
                                    placeholder={t('customers.internal_code_placeholder')}
                                    icon={<Tag size={18} />}
                                    value={formData.internalCode}
                                    onChange={(e) => updateField('internalCode', e.target.value)}
                                />
                                <InputField
                                    id="customer-identification"
                                    label={t('customers.input_identification')}
                                    placeholder={t('customers.identification_placeholder')}
                                    icon={<Search size={18} />}
                                    value={formData.identificationNumber}
                                    onChange={(e) => updateField('identificationNumber', e.target.value)}
                                />
                            </div>
                        </section>

                        {/* —— Sección 2: Contacto y Ubicación —— */}
                        <section className="flex flex-col gap-4">
                            <div className="flex items-center gap-2 pb-1 border-b border-border/50">
                                <MapPin size={14} className="text-primary" />
                                <h3 className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">{t('customers.modal_section_contact')}</h3>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <InputField
                                    id="customer-contact-name"
                                    label={t('customers.input_contact_name')}
                                    placeholder={t('customers.contact_person_placeholder')}
                                    icon={<User size={18} />}
                                    value={formData.contactName}
                                    onChange={(e) => updateField('contactName', e.target.value)}
                                />
                                <InputField
                                    id="customer-phone"
                                    label={t('customers.input_phone')}
                                    mask="phone"
                                    value={formData.phone}
                                    onChange={(e) => updateField('phone', e.target.value)}
                                />
                                <InputField
                                    id="customer-email"
                                    type="email"
                                    label={t('customers.input_email')}
                                    placeholder={t('customers.input_email_placeholder')}
                                    icon={<Mail size={18} />}
                                    value={formData.email}
                                    onChange={(e) => updateField('email', e.target.value)}
                                    className="sm:col-span-2"
                                />
                                <InputField
                                    id="customer-department"
                                    label={t('customers.input_department')}
                                    placeholder={t('customers.filter_department')}
                                    icon={<MapPin size={18} />}
                                    value={formData.department}
                                    onChange={(e) => updateField('department', e.target.value)}
                                />
                                <InputField
                                    id="customer-municipality"
                                    label={t('customers.input_municipality')}
                                    placeholder={t('customers.input_municipality')}
                                    icon={<MapPin size={18} />}
                                    value={formData.municipality}
                                    onChange={(e) => updateField('municipality', e.target.value)}
                                />
                                <div className="flex flex-col gap-1.5 sm:col-span-2">
                                    <label className="text-sm font-semibold text-heading ml-0.5">{t('customers.input_address')}</label>
                                    <textarea
                                        rows={2}
                                        className="w-full bg-white border border-border rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all shadow-sm resize-none"
                                        placeholder={t('customers.input_address_placeholder')}
                                        value={formData.address}
                                        onChange={(e) => updateField('address', e.target.value)}
                                    />
                                </div>
                            </div>
                        </section>

                        {/* —— Sección 3: Configuración y Administración —— */}
                        <section className="flex flex-col gap-4">
                            <div className="flex items-center gap-2 pb-1 border-b border-border/50">
                                <SlidersHorizontal size={14} className="text-primary" />
                                <h3 className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">{t('customers.modal_section_config')}</h3>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="flex flex-col gap-1.5">
                                    <label className="text-sm font-semibold text-heading ml-0.5">{t('customers.input_price_type')}</label>
                                    <select
                                        value={formData.price_type}
                                        onChange={(e) => updateField('price_type', e.target.value as CustomerFormData['price_type'])}
                                        className="w-full bg-white border border-border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all shadow-sm appearance-none cursor-pointer"
                                    >
                                        <option value="cliente">{t('customers.filter_price_regular')}</option>
                                        <option value="empleado">{t('customers.filter_price_employee')}</option>
                                        <option value="mayoreo">{t('customers.filter_price_wholesale')}</option>
                                    </select>
                                </div>
                                <div className="flex flex-col gap-1.5">
                                    <label className="text-sm font-semibold text-heading ml-0.5">{t('customers.input_status')}</label>
                                    <div className="flex bg-surface p-1 rounded-xl border border-border h-[42px]">
                                        <button
                                            type="button"
                                            onClick={() => updateField('status', 'activo')}
                                            className={`flex-1 flex items-center justify-center text-xs font-bold rounded-lg transition-all ${formData.status === 'activo' ? 'bg-primary text-white shadow-md' : 'text-text-secondary hover:text-heading hover:bg-white'}`}
                                        >
                                            {t('customers.filter_active')}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => updateField('status', 'inactivo')}
                                            className={`flex-1 flex items-center justify-center text-xs font-bold rounded-lg transition-all ${formData.status === 'inactivo' ? 'bg-error text-white shadow-md' : 'text-text-secondary hover:text-heading hover:bg-white'}`}
                                        >
                                            {t('customers.filter_inactive')}
                                        </button>
                                    </div>
                                </div>

                                {canAssignSeller && (
                                    <div className="flex flex-col gap-1.5 sm:col-span-2 mt-1">
                                        <label className="text-sm font-semibold text-heading ml-0.5 flex items-center gap-2">
                                            {t('customers.input_seller')}
                                        </label>
                                        <div className="relative">
                                            <select
                                                value={formData.assigned_seller_id || 'unassigned'}
                                                onChange={(e) => updateField('assigned_seller_id', e.target.value === 'unassigned' ? '' : e.target.value)}
                                                className="w-full bg-white border border-border rounded-xl px-10 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all shadow-sm appearance-none cursor-pointer"
                                            >
                                                <option value="unassigned">{t('customers.unassigned_seller')}</option>
                                                {sellers.map(s => (
                                                    <option key={s.id} value={s.id}>{s.full_name}</option>
                                                ))}
                                            </select>
                                            <User size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary/50" />
                                        </div>
                                    </div>
                                )}

                                <div className="flex flex-col gap-1.5 sm:col-span-2 mt-2">
                                    <label className="text-sm font-semibold text-heading ml-0.5">{t('customers.input_notes')}</label>
                                    <textarea
                                        rows={3}
                                        className="w-full bg-white border border-border rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all shadow-sm resize-none"
                                        placeholder={t('customers.input_notes_placeholder')}
                                        value={formData.notes}
                                        onChange={(e) => updateField('notes', e.target.value)}
                                    />
                                </div>
                            </div>
                        </section>

                        {error && (
                            <div className="p-4 bg-error/10 border border-error/20 rounded-xl text-error text-sm font-medium flex items-center gap-3 animate-in fade-in slide-in-from-top-1">
                                <X size={18} className="bg-error text-white rounded-full p-0.5" />
                                {error}
                            </div>
                        )}
                    </div>

                    <div className="px-lg py-6 pb-24 sm:pb-6 bg-surface border-t border-border flex flex-col sm:flex-row justify-end gap-3 shrink-0">
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={closeModal}
                            disabled={isSubmitting}
                            className="w-full sm:w-auto order-2 sm:order-1 h-12 px-8 font-bold"
                        >
                            {t('common.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            isLoading={isSubmitting}
                            className="w-full sm:w-auto order-1 sm:order-2 h-12 px-8 font-bold shadow-md shadow-primary/20"
                        >
                            {formData.id ? t('customers.save_changes') : t('customers.register_customer')}
                        </Button>
                    </div>
                </form>
            </div>
        </div>
    );
};
