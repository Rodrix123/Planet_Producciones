// Formato del correo de una cuenta de acceso (lo usan las rutas de cuentasAcceso.routes.ts).

/**
 * Correo con forma válida: una sola @ con algo antes, sin espacios, y un dominio con un punto que
 * tenga algo a cada lado ("a@b.co"). Acepta exactamente lo mismo que /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
 * pero recorre el texto una sola vez: esa expresión retrocedía de forma cuadrática con textos largos.
 * Las rutas comprueban antes el largo máximo.
 */
export function esCorreoValido(correo: string): boolean {
    const arroba = correo.indexOf('@');
    if (arroba <= 0 || correo.includes('@', arroba + 1)) return false;
    if (/\s/.test(correo)) return false;
    const dominio = correo.slice(arroba + 1);
    const punto = dominio.indexOf('.', 1);
    return punto !== -1 && punto < dominio.length - 1;
}
