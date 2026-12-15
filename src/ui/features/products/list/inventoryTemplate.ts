import { EXCEL_HEADERS } from '../../../../config/constants';

/** Genera y descarga la plantilla base de importacion de lotes (xlsx se carga bajo demanda). */
export const downloadInventoryTemplate = async (): Promise<void> => {
    const { utils, writeFile } = await import('xlsx');
    const dummyData = [
        {
            [EXCEL_HEADERS.PRODUCTO]: 'Manzana Gala',
            [EXCEL_HEADERS.CALIBRE]: '100s',
            [EXCEL_HEADERS.MARCA]: 'Washington',
            [EXCEL_HEADERS.CALIDAD]: 'CAT 1',
            [EXCEL_HEADERS.EMBARQUE]: 'EMB-001',
            [EXCEL_HEADERS.INGRESO]: '2026-02-25',
            [EXCEL_HEADERS.DIAS_EN_BODEGA]: 13, // referencia visual para el usuario
            [EXCEL_HEADERS.INVENTARIO]: 500,
            [EXCEL_HEADERS.PRECIO]: 1.50,
            [EXCEL_HEADERS.CATEGORIA]: 'Frutas'
        },
        {
            [EXCEL_HEADERS.PRODUCTO]: 'Uva Red Globe',
            [EXCEL_HEADERS.CALIBRE]: 'L',
            [EXCEL_HEADERS.MARCA]: 'Campos del Sur',
            [EXCEL_HEADERS.CALIDAD]: 'Premium',
            [EXCEL_HEADERS.EMBARQUE]: 'EMB-002',
            [EXCEL_HEADERS.INGRESO]: '2026-02-26',
            [EXCEL_HEADERS.DIAS_EN_BODEGA]: 12,
            [EXCEL_HEADERS.INVENTARIO]: 300,
            [EXCEL_HEADERS.PRECIO]: 2.80,
            [EXCEL_HEADERS.CATEGORIA]: 'Uvas'
        }
    ];

    const worksheet = utils.json_to_sheet(dummyData);
    // 10 columnas (incluye DIAS EN BODEGA)
    worksheet['!cols'] = [
        { wch: 25 }, { wch: 10 }, { wch: 20 }, { wch: 15 }, { wch: 15 },
        { wch: 15 }, { wch: 18 }, { wch: 15 }, { wch: 15 }, { wch: 20 }
    ];

    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, worksheet, 'Lotes_Teknergy');
    writeFile(workbook, 'PlantillaBase_Lotes.xlsx');
};
