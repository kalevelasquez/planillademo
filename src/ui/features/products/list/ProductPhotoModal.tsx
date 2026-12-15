import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { useToast } from '../../../../context/ToastContext';
import type { Product } from '../../../../services/productService';
import { ProductImageControl } from '../components/ProductImageControl';

export interface ProductPhotoModalProps {
    product: Product;
    onClose: () => void;
    /** Nueva URL publica (o null si se quito). El contenedor la aplica a todo el grupo (`applyGroupImage`). */
    onChange: (imageUrl: string | null) => void;
}

/**
 * "Cambiar foto": envuelve el `ProductImageControl` SIN cambios (subir/reemplazar/quitar). La foto aplica a
 * todos los lotes del grupo (nombre + calibre + calidad); eso lo resuelve el servicio y el parche de la lista
 * lo hace el contenedor con `applyGroupImage`. Aqui solo se refleja la imagen vigente dentro del modal.
 */
export const ProductPhotoModal: React.FC<ProductPhotoModalProps> = ({ product, onClose, onChange }) => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const titleId = useId();
    const [imageUrl, setImageUrl] = useState<string | null>(product.image_url ?? null);

    const handleChange = (url: string | null) => {
        setImageUrl(url);
        onChange(url);
    };

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center p-md bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
            onClick={onClose}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className="bg-white rounded-lg shadow-modals w-[90vw] max-w-[26rem] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
                onClick={e => e.stopPropagation()}
                onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
            >
                <div className="flex items-start justify-between gap-sm px-lg py-md border-b border-border bg-surface/50">
                    <div className="min-w-0">
                        <h2 id={titleId} className="text-h3 text-heading">{t('inventory.list.modals.photo.title')}</h2>
                        <p className="truncate text-caption text-text-secondary">
                            {product.name} · {product.caliber} · {product.quality}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label={t('inventory.list.actions.close')}
                        className="p-xs text-text-secondary hover:bg-white hover:text-error rounded-sm transition-colors"
                    >
                        <X size={20} />
                    </button>
                </div>

                <div className="flex flex-col gap-md p-lg">
                    <ProductImageControl
                        product={{ ...product, image_url: imageUrl }}
                        canEdit
                        onChange={handleChange}
                        onError={message => showToast(message, 'error')}
                    />
                    <p className="text-caption text-text-secondary">{t('inventory.list.modals.photo.hint')}</p>
                </div>
            </div>
        </div>
    );
};
