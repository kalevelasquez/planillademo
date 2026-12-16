const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Guarda de ids de la URL: un id mal formado no debe llegar a PostgREST (error 22P02 de Postgres). */
export const isUuid = (value: string): boolean => UUID_RE.test(value);
