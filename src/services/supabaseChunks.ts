/** PostgREST limita cada respuesta a 1000 filas (max-rows por defecto de Supabase). */
export const SUPABASE_PAGE_SIZE = 1000;

interface ChunkResult<T> {
    data: T[] | null;
    error: unknown;
}

/**
 * Lee TODAS las filas de una consulta pidiendo paginas de 1000 con `range(from, to)` hasta que
 * una pagina llega incompleta. `build` debe devolver la consulta ya con un `order(...)` estable
 * (sin orden, las paginas pueden solaparse o saltarse filas). Un error en cualquier pagina se
 * relanza tal cual para que el llamador distinga "fallo" de "0 filas".
 */
export async function fetchAllInChunks<T>(
    build: (from: number, to: number) => PromiseLike<ChunkResult<T>>,
    pageSize: number = SUPABASE_PAGE_SIZE,
): Promise<T[]> {
    const all: T[] = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await build(from, from + pageSize - 1);
        if (error) throw error;
        const page = data ?? [];
        all.push(...page);
        if (page.length < pageSize) return all;
    }
}
