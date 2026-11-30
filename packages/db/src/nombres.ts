// Cómo se escribe el nombre de un cliente antes de guardarlo: cada nombre y apellido con mayúscula
// inicial. Es lógica pura y el único lugar donde está la regla (la usan las cotizaciones y los eventos).

// Partículas de los apellidos: van en minúscula salvo que el nombre empiece por ellas.
const PARTICULAS = new Set(["de", "del", "la", "las", "los", "y"]);

// Letra que abre una palabra o que sigue a un guion, apóstrofo, punto, paréntesis, comilla o barra.
const LETRA_INICIAL = /(^|[-'’.("/])(\p{L})/gu;

// Mayúscula en medio de una palabra bien escrita ("McDonald"): se respeta como la escribieron.
const MAYUSCULA_INTERNA = /\p{Lu}\p{Ll}+\p{Lu}\p{Ll}/u;

/**
 * "juan PÉREZ" → "Juan Pérez"; "maría de la cruz" → "María de la Cruz". También recorta el texto y
 * junta los espacios repetidos.
 */
export function capitalizarNombre(nombre: string): string {
  return nombre
    .trim()
    .split(/\s+/)
    .map((palabra, posicion) => {
      const minuscula = palabra.toLocaleLowerCase("es-CO");
      if (posicion > 0 && PARTICULAS.has(minuscula)) return minuscula;
      const base = MAYUSCULA_INTERNA.test(palabra) ? palabra : minuscula;
      return base.replace(
        LETRA_INICIAL,
        (_, antes: string, letra: string) => antes + letra.toLocaleUpperCase("es-CO"),
      );
    })
    .join(" ");
}
