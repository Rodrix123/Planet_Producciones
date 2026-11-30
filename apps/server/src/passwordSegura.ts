// Reglas para una contraseña nueva (cambio de contraseña y cuentas que crea la administradora).
// Es lógica pura, sin base de datos, para poder probarla a fondo (test/password-segura.test.ts).
// La web muestra las mismas reglas mientras se escribe (apps/web/src/shared/passwordSegura.ts):
// si cambian aquí, hay que cambiarlas allá.
//
// Por qué estas reglas: con 8 caracteres se aceptaban "12345678" o "planet2026", que son de las
// primeras que prueba quien intenta entrar a la fuerza. Lo que más protege es el largo y evitar lo
// predecible (palabras comunes, el propio nombre o correo, repeticiones), no exigir símbolos raros
// que llevan a anotar la contraseña en un papel.

export const PASSWORD_MIN = 10;
/** Supabase (bcrypt) solo tiene en cuenta los primeros 72 bytes: más largo da una falsa sensación de seguridad. */
export const PASSWORD_MAX = 72;

/** Palabras y claves que aparecen primero en cualquier lista de contraseñas filtradas o se adivinan por la empresa. */
const COMUNES = [
    'password', 'contrasena', 'clave', 'qwerty', 'asdfgh', 'zxcvbn', 'abc123', 'admin', 'administrador',
    'secretaria', 'logistica', 'bienvenido', 'bienvenida', 'colombia', 'manizales', 'pereira', 'armenia',
    'planet', 'planeta', 'producciones', 'planetproducciones', 'eventos', 'evento', 'iloveyou', 'teamo',
    'letmein', 'welcome', 'dragon', 'monkey', 'football', 'futbol', 'america', 'nacional', 'millonarios'
];

/** Minúsculas y sin tildes, para comparar sin que una mayúscula o una tilde cambien el resultado. */
function normalizar(texto: string): string {
    return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Seis o más caracteres seguidos en orden (123456, abcdef, 654321...). */
function tieneSecuencia(texto: string): boolean {
    let subiendo = 1;
    let bajando = 1;
    for (let i = 1; i < texto.length; i++) {
        const d = texto.charCodeAt(i) - texto.charCodeAt(i - 1);
        subiendo = d === 1 ? subiendo + 1 : 1;
        bajando = d === -1 ? bajando + 1 : 1;
        if (subiendo >= 6 || bajando >= 6) return true;
    }
    return false;
}

/**
 * Por qué una contraseña nueva no sirve, o null si cumple. `nombre` y `correo` son los de la persona:
 * la contraseña no puede contenerlos (es lo primero que se intenta).
 */
export function problemaConPassword(password: unknown, persona: { nombre?: string | null; correo?: string | null } = {}): string | null {
    if (typeof password !== 'string' || password.length === 0) return 'Escribe la nueva contraseña';
    if (password.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`;
    if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX) return `La contraseña es demasiado larga (máximo ${PASSWORD_MAX} caracteres)`;
    if (password.trim() !== password) return 'La contraseña no puede empezar ni terminar con espacios';

    const p = normalizar(password);
    if (new Set(p).size < 5) return 'La contraseña repite demasiado los mismos caracteres';
    if (/^\d+$/.test(p)) return 'La contraseña no puede ser solo números';
    if (tieneSecuencia(p)) return 'La contraseña no puede tener secuencias como 123456 o abcdef';

    // La parte de letras, sin números ni símbolos ("Planet2026!" -> "planet").
    const soloLetras = p.replace(/[^a-z]/g, '');
    if (COMUNES.some((c) => soloLetras === c || (c.length >= 6 && p.includes(c)))) {
        return 'La contraseña es demasiado común o fácil de adivinar';
    }

    const partesPersonales = [
        ...normalizar(persona.nombre || '').split(/[^a-z0-9]+/),
        ...normalizar((persona.correo || '').split('@')[0]).split(/[^a-z0-9]+/)
    ].filter((parte) => parte.length >= 4);
    if (partesPersonales.some((parte) => p.includes(parte))) {
        return 'La contraseña no puede contener tu nombre ni tu correo';
    }

    return null;
}
