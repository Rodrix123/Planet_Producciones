// Formato del teléfono, del documento y del correo de un cliente. Es lógica pura y el único lugar donde
// está la regla: la usan el cotizador (en el navegador) y el servidor (cotizaciones y eventos).
// Solo comprueban la forma; no cambian lo que se guarda.

// Teléfono: dígitos, con un "+" inicial opcional y separados como se quiera con espacios, puntos,
// guiones o paréntesis. De 7 (fijo sin indicativo) a 15 dígitos (máximo internacional, E.164).
const TELEFONO_CARACTERES = /^\+?[0-9 ().-]+$/;

// Documento: cédula, cédula de extranjería, NIT o pasaporte. Sin contar espacios ni puntos, de 5 a 20
// letras, números o guiones, con al menos 5 números.
const DOCUMENTO_CARACTERES = /^[A-Za-z0-9-]{5,20}$/;

export const MENSAJE_TELEFONO = "El teléfono no es válido: escribe entre 7 y 15 números.";
export const MENSAJE_DOCUMENTO = "El documento no es válido: escribe entre 5 y 20 números o letras (mínimo 5 números).";

const contarDigitos = (texto: string): number => texto.replace(/[^0-9]/g, "").length;

export function esTelefonoValido(telefono: string): boolean {
  const limpio = telefono.trim();
  if (!TELEFONO_CARACTERES.test(limpio)) return false;
  const digitos = contarDigitos(limpio);
  return digitos >= 7 && digitos <= 15;
}

export function esDocumentoValido(documento: string): boolean {
  const limpio = documento.replace(/[\s.]/g, "");
  return DOCUMENTO_CARACTERES.test(limpio) && contarDigitos(limpio) >= 5;
}

export const CAMPOS_CONTACTO = ["nombre", "correo", "telefono", "documento"] as const;
export type CampoContacto = (typeof CAMPOS_CONTACTO)[number];
export type DatosContacto = Record<CampoContacto, string>;

/**
 * Forma de un correo: una sola @ con algo antes, sin espacios y un dominio con un punto que tenga algo
 * a cada lado ("a@b.co"). Acepta lo mismo que la expresión /^[^\s@]+@[^\s@]+\.[^\s@]+$/ que reemplaza,
 * pero recorre el texto una sola vez: esa expresión retrocedía de forma cuadrática con textos largos.
 * No revisa el largo: cada llamador conserva el suyo (el cotizador, cotizacionEntrada.ts y eventos.ts).
 */
export function tieneFormaDeCorreo(correo: string): boolean {
  const arroba = correo.indexOf("@");
  if (arroba <= 0 || correo.includes("@", arroba + 1)) return false;
  if (/\s/.test(correo)) return false;
  const dominio = correo.slice(arroba + 1);
  const punto = dominio.indexOf(".", 1);
  return punto !== -1 && punto < dominio.length - 1;
}

/** Qué tiene mal un dato de contacto del cotizador, o "" si está bien. Los cuatro son obligatorios. */
export function errorDeContacto(campo: CampoContacto, valor: string): string {
  const limpio = valor.trim();
  switch (campo) {
    case "nombre":
      if (!limpio) return "Escribe el nombre completo.";
      return limpio.length > 100 ? "El nombre es demasiado largo (máximo 100 caracteres)." : "";
    case "correo":
      if (!limpio) return "Escribe el correo electrónico.";
      return limpio.length > 150 || !tieneFormaDeCorreo(limpio) ? "El correo no es válido." : "";
    case "telefono":
      if (!limpio) return "Escribe el teléfono o celular.";
      return limpio.length > 30 || !esTelefonoValido(limpio) ? MENSAJE_TELEFONO : "";
    case "documento":
      if (!limpio) return "Escribe el documento.";
      return limpio.length > 50 || !esDocumentoValido(limpio) ? MENSAJE_DOCUMENTO : "";
  }
}

/** El primer error en el orden del formulario, o "" si todos los datos están bien. */
export function primerErrorDeContacto(datos: DatosContacto): string {
  for (const campo of CAMPOS_CONTACTO) {
    const error = errorDeContacto(campo, datos[campo]);
    if (error) return error;
  }
  return "";
}
