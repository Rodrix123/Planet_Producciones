// Cifrado de los datos sensibles que se guardan en la base (documentos, teléfonos, cuentas bancarias,
// salarios). Se cifra en el servidor, ANTES de mandar el dato a la base, con AES-256-GCM: en la base
// (y en sus copias de seguridad, en el panel de Supabase o en una filtración) solo queda un texto
// ilegible como "enc:v1:Qm9…". Quien no tenga la clave no puede leerlo ni cambiarlo sin que se note
// (GCM detecta cualquier alteración).
//
// La clave vive SOLO en el servidor, en la variable de entorno CLAVE_CIFRADO_DATOS (32 bytes en
// base64; se genera con `npm run clave:cifrado` en apps/server). Si se pierde, los datos cifrados
// no se pueden recuperar: hay que guardarla también en un lugar seguro fuera del servidor.
//
// Cambio de clave: se pone la nueva en CLAVE_CIFRADO_DATOS y la vieja en CLAVE_CIFRADO_DATOS_ANTERIOR;
// se lee con cualquiera de las dos y se escribe con la nueva. Luego se corre
// `npm run cifrar:datos` para reescribir todo con la nueva y se quita la anterior.
//
// Los datos viejos sin cifrar se siguen leyendo tal cual (no empiezan por "enc:v1:"), así el sistema
// funciona igual antes y después de correr la migración.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const PREFIJO = "enc:v1:";
const LARGO_IV = 12;
const LARGO_ETIQUETA = 16;

/** Error de configuración o de un dato que no se pudo descifrar (clave equivocada o dato alterado). */
export class ErrorCifrado extends Error {}

let claves: { actual: Buffer; anterior: Buffer | null } | null = null;

function leerClave(nombre: string, valor: string | undefined): Buffer | null {
  if (!valor?.trim()) return null;
  const clave = Buffer.from(valor.trim(), "base64");
  if (clave.length !== 32) {
    throw new ErrorCifrado(`${nombre} debe tener 32 bytes en base64 (genera una con: npm run clave:cifrado)`);
  }
  return clave;
}

function obtenerClaves(): { actual: Buffer; anterior: Buffer | null } {
  if (claves) return claves;
  const actual = leerClave("CLAVE_CIFRADO_DATOS", process.env.CLAVE_CIFRADO_DATOS);
  if (!actual) {
    throw new ErrorCifrado("Falta configurar CLAVE_CIFRADO_DATOS en apps/server/.env (genera una con: npm run clave:cifrado)");
  }
  claves = { actual, anterior: leerClave("CLAVE_CIFRADO_DATOS_ANTERIOR", process.env.CLAVE_CIFRADO_DATOS_ANTERIOR) };
  return claves;
}

/** Comprueba al arrancar que la clave exista y sea válida: mejor no arrancar que guardar sin cifrar. */
export function verificarClaveCifrado(): void {
  claves = null;
  obtenerClaves();
}

/** true si el valor ya está cifrado con este módulo. */
export function estaCifrado(valor: unknown): valor is string {
  return typeof valor === "string" && valor.startsWith(PREFIJO);
}

/**
 * Cifra un texto. null/undefined quedan en null y el texto vacío se deja vacío (no hay nada que
 * proteger). Un valor ya cifrado no se vuelve a cifrar. Cada llamada usa un IV aleatorio: el mismo
 * dato cifrado dos veces da textos distintos.
 */
export function cifrar(valor: string | number | null | undefined): string | null {
  if (valor === null || valor === undefined) return null;
  const texto = String(valor);
  if (texto === "" || estaCifrado(texto)) return texto;
  const iv = randomBytes(LARGO_IV);
  const cifrador = createCipheriv("aes-256-gcm", obtenerClaves().actual, iv);
  const datos = Buffer.concat([cifrador.update(texto, "utf8"), cifrador.final()]);
  return PREFIJO + Buffer.concat([iv, cifrador.getAuthTag(), datos]).toString("base64url");
}

function descifrarCon(clave: Buffer, paquete: Buffer): string {
  const iv = paquete.subarray(0, LARGO_IV);
  const etiqueta = paquete.subarray(LARGO_IV, LARGO_IV + LARGO_ETIQUETA);
  const datos = paquete.subarray(LARGO_IV + LARGO_ETIQUETA);
  const descifrador = createDecipheriv("aes-256-gcm", clave, iv);
  descifrador.setAuthTag(etiqueta);
  return Buffer.concat([descifrador.update(datos), descifrador.final()]).toString("utf8");
}

/**
 * Descifra un valor guardado. Lo que no está cifrado (datos anteriores a la migración) se devuelve
 * igual. Si el dato fue alterado o la clave no es la correcta, lanza ErrorCifrado.
 */
export function descifrar(valor: string | null | undefined): string | null {
  if (valor === null || valor === undefined) return null;
  if (!estaCifrado(valor)) return valor;
  const paquete = Buffer.from(valor.slice(PREFIJO.length), "base64url");
  if (paquete.length < LARGO_IV + LARGO_ETIQUETA) throw new ErrorCifrado("Dato cifrado incompleto");
  const { actual, anterior } = obtenerClaves();
  for (const clave of anterior ? [actual, anterior] : [actual]) {
    try {
      return descifrarCon(clave, paquete);
    } catch {
      // se prueba con la otra clave
    }
  }
  throw new ErrorCifrado("No se pudo descifrar un dato: la clave no coincide o el dato fue alterado");
}

// ---------------------------------------------------------------------------------------------
// Archivos (contratos firmados): mismo cifrado, con una marca al inicio para reconocerlos.
// ---------------------------------------------------------------------------------------------

const MARCA_ARCHIVO = Buffer.from("PPENC1\n", "latin1");

/** true si el contenido es un archivo cifrado con cifrarArchivo. */
export function archivoCifrado(contenido: Buffer): boolean {
  return contenido.subarray(0, MARCA_ARCHIVO.length).equals(MARCA_ARCHIVO);
}

/** Cifra el contenido de un archivo (no lo vuelve a cifrar si ya lo está). */
export function cifrarArchivo(contenido: Buffer): Buffer {
  if (archivoCifrado(contenido)) return contenido;
  const iv = randomBytes(LARGO_IV);
  const cifrador = createCipheriv("aes-256-gcm", obtenerClaves().actual, iv);
  const datos = Buffer.concat([cifrador.update(contenido), cifrador.final()]);
  return Buffer.concat([MARCA_ARCHIVO, iv, cifrador.getAuthTag(), datos]);
}

/** Descifra un archivo; uno sin cifrar (subido antes) se devuelve igual. */
export function descifrarArchivo(contenido: Buffer): Buffer {
  if (!archivoCifrado(contenido)) return contenido;
  const iv = contenido.subarray(MARCA_ARCHIVO.length, MARCA_ARCHIVO.length + LARGO_IV);
  const etiqueta = contenido.subarray(MARCA_ARCHIVO.length + LARGO_IV, MARCA_ARCHIVO.length + LARGO_IV + LARGO_ETIQUETA);
  const datos = contenido.subarray(MARCA_ARCHIVO.length + LARGO_IV + LARGO_ETIQUETA);
  const { actual, anterior } = obtenerClaves();
  for (const clave of anterior ? [actual, anterior] : [actual]) {
    try {
      const descifrador = createDecipheriv("aes-256-gcm", clave, iv);
      descifrador.setAuthTag(etiqueta);
      return Buffer.concat([descifrador.update(datos), descifrador.final()]);
    } catch {
      // se prueba con la otra clave
    }
  }
  throw new ErrorCifrado("No se pudo descifrar el archivo: la clave no coincide o el archivo fue alterado");
}

/** Copia del objeto con los campos indicados descifrados (los demás quedan igual). */
export function descifrarCampos<T extends object>(fila: T, campos: readonly (keyof T)[]): T {
  const copia = { ...fila };
  for (const campo of campos) {
    const valor = copia[campo];
    if (typeof valor === "string") copia[campo] = descifrar(valor) as T[keyof T];
  }
  return copia;
}

/** Copia del objeto con los campos indicados cifrados. */
export function cifrarCampos<T extends object>(fila: T, campos: readonly (keyof T)[]): T {
  const copia = { ...fila };
  for (const campo of campos) {
    const valor = copia[campo];
    if (typeof valor === "string" || typeof valor === "number") copia[campo] = cifrar(valor) as T[keyof T];
  }
  return copia;
}
