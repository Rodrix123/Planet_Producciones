// Separador de miles del monto que se escribe en «Añadir pago» (pagos.ts). Aparte y sin DOM para poder probarlo.

/**
 * Pone un punto cada tres dígitos, contando desde la derecha: "1500000" -> "1.500.000". Recibe solo
 * dígitos. Recorre el texto una sola vez: la expresión /\B(?=(\d{3})+(?!\d))/g que reemplaza volvía a
 * mirar todos los dígitos siguientes desde cada posición, y pegar un número muy largo congelaba el campo.
 */
export function separarMiles(digitos: string): string {
    let conPuntos = '';
    for (let i = 0; i < digitos.length; i++) {
        if (i > 0 && (digitos.length - i) % 3 === 0) conPuntos += '.';
        conPuntos += digitos.charAt(i);
    }
    return conPuntos;
}
