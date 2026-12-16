import type { Customer } from '../../../../services/customerService';

export interface BulkAssignResult {
    succeeded: number;
    failed: { id: string; name: string }[];
    /** true si `isAborted` detuvo el proceso antes de terminar todos los clientes. */
    aborted: boolean;
}

export interface BulkAssignOptions {
    /** Se llama tras procesar cada cliente (ok o fallo) con el total procesado hasta ahora. */
    onProgress?: (done: number) => void;
    /** Se consulta ANTES de cada cliente; `true` detiene el proceso. */
    isAborted?: () => boolean;
}

/**
 * Asigna el vendedor a cada cliente de forma SECUENCIAL (carga acotada, progreso y abortable). Nunca lanza:
 * los fallos se acumulan por nombre para el resumen "X asignados, Y fallaron".
 */
export async function runBulkAssign(
    targets: Pick<Customer, 'id' | 'business_name'>[],
    sellerId: string,
    assign: (customerId: string, sellerId: string) => Promise<void>,
    opts: BulkAssignOptions = {},
): Promise<BulkAssignResult> {
    let succeeded = 0;
    let done = 0;
    const failed: BulkAssignResult['failed'] = [];
    for (const target of targets) {
        if (opts.isAborted?.()) return { succeeded, failed, aborted: true };
        try {
            await assign(target.id, sellerId);
            succeeded += 1;
        } catch {
            failed.push({ id: target.id, name: target.business_name });
        }
        done += 1;
        try {
            opts.onProgress?.(done);
        } catch {
            // un callback de UI que falla no debe cortar la asignacion
        }
    }
    return { succeeded, failed, aborted: false };
}
