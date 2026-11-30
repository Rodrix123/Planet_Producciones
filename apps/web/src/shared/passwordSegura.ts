// Reglas para una contraseña nueva, para avisar mientras se escribe. Son una copia de las del servidor
// (apps/server/src/passwordSegura.ts), que es quien decide: si cambian allá, hay que cambiarlas aquí.

export const PASSWORD_MIN = 10;
const PASSWORD_MAX = 72;

const COMUNES = [
    'password', 'contrasena', 'clave', 'qwerty', 'asdfgh', 'zxcvbn', 'abc123', 'admin', 'administrador',
    'secretaria', 'logistica', 'bienvenido', 'bienvenida', 'colombia', 'manizales', 'pereira', 'armenia',
    'planet', 'planeta', 'producciones', 'planetproducciones', 'eventos', 'evento', 'iloveyou', 'teamo',
    'letmein', 'welcome', 'dragon', 'monkey', 'football', 'futbol', 'america', 'nacional', 'millonarios'
];

function normalizar(texto: string): string {
    return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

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

/** Cada requisito, para mostrarlo como lista que se va marcando mientras se escribe. */
export interface RequisitoPassword {
    texto: string;
    cumple: boolean;
}

export function revisarPassword(password: string, persona: { nombre?: string | null; correo?: string | null } = {}): RequisitoPassword[] {
    const p = normalizar(password);
    const soloLetras = p.replace(/[^a-z]/g, '');
    const partes = [
        ...normalizar(persona.nombre || '').split(/[^a-z0-9]+/),
        ...normalizar((persona.correo || '').split('@')[0]).split(/[^a-z0-9]+/)
    ].filter((parte) => parte.length >= 4);

    return [
        {
            texto: `Al menos ${PASSWORD_MIN} caracteres`,
            cumple: password.length >= PASSWORD_MIN && new TextEncoder().encode(password).length <= PASSWORD_MAX && password.trim() === password
        },
        {
            texto: 'Sin repeticiones ni secuencias (123456, abcdef) y no solo números',
            cumple: password.length > 0 && new Set(p).size >= 5 && !/^\d+$/.test(p) && !tieneSecuencia(p)
        },
        {
            texto: 'Nada común ni de la empresa (contraseña, planet, eventos...)',
            cumple: password.length > 0 && !COMUNES.some((c) => soloLetras === c || (c.length >= 6 && p.includes(c)))
        },
        {
            texto: 'Sin tu nombre ni tu correo',
            cumple: password.length > 0 && !partes.some((parte) => p.includes(parte))
        }
    ];
}
