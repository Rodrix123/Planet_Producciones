import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';
import { pluginContenido } from './institucional/plugin-contenido';

const serverDir = fileURLToPath(new URL('../server', import.meta.url));
const institucionalDir = fileURLToPath(new URL('./institucional', import.meta.url));

// Páginas legales del sitio institucional que enlaza el pie de la web pública.
const PAGINAS_LEGALES = ['privacidad', 'terminos', 'eliminacion-datos'];
const SECCIONES_WEB_PUBLICA = {
    inicio: 'index.html',
    nosotros: 'nosotros.html',
    servicios: 'servicios.html',
    cobertura: 'index.html#tCobertura',
    galeria: 'galeria.html',
    contacto: 'contacto.html'
};

/**
 * Muestra en esta web las páginas legales del sitio institucional, tal cual:
 * las llena con plugin-contenido (solo los HTML de institucional/; el resto no se
 * toca) y carga su propio script. Adapta los enlaces a la estructura de la web
 * pública y mantiene accesibles las rutas cortas en desarrollo.
 */
function paginasLegales(): Plugin {
    const contenido = pluginContenido({
        raiz: institucionalDir,
        carpetaRecursos: fileURLToPath(new URL('./public', import.meta.url))
    });
    const transformar = contenido.transformIndexHtml;
    const llenar =
        typeof transformar === 'function' ? transformar
        : transformar === undefined ? undefined
        : 'handler' in transformar ? transformar.handler
        : transformar.transform;
    const vigilar = contenido.configureServer;
    const esInstitucional = (archivo: string) => {
        const ruta = relative(institucionalDir, archivo);
        return ruta !== '' && !ruta.startsWith('..') && !isAbsolute(ruta);
    };

    return {
        ...contenido,
        name: 'planet:paginas-legales',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const [ruta = '', consulta] = (req.url ?? '').split('?');
                const pagina = ruta.replace(/^\/|\/$/g, '');
                if (PAGINAS_LEGALES.includes(pagina)) {
                    res.writeHead(302, { Location: `/institucional/${pagina}.html${consulta === undefined ? '' : `?${consulta}`}` });
                    res.end();
                    return;
                }
                next();
            });
            if (typeof vigilar === 'function') return vigilar.call(this, server);
        },
        transformIndexHtml: {
            order: 'pre',
            async handler(html, ctx) {
                if (!esInstitucional(ctx.filename) || !llenar) return html;
                const lleno = await llenar.call(this, html, ctx);
                if (typeof lleno !== 'string') return lleno;
                // Su script es institucional/src/main.ts: en esta raíz, /src/main.ts es el del cotizador
                let adaptado = lleno.split('src="/src/').join('src="/institucional/src/');
                for (const pagina of PAGINAS_LEGALES) {
                    adaptado = adaptado.split(`href="/${pagina}"`).join(`href="./${pagina}.html"`);
                }
                for (const [seccion, destino] of Object.entries(SECCIONES_WEB_PUBLICA)) {
                    adaptado = adaptado.split(`href="/#${seccion}"`).join(`href="../${destino}"`);
                }
                return adaptado;
            }
        }
    };
}


// Dirección pública del sitio (ej. https://planetproducciones.com), usada en las
// etiquetas para compartir el enlace en WhatsApp/Instagram, que exigen una URL
// absoluta. Se define al construir: VITE_SITE_URL=https://... npm run build
const urlSitio = (process.env.VITE_SITE_URL || '').replace(/[/]$/, '');
const sitioUrl = (): Plugin => ({
    name: 'sitio-url',
    transformIndexHtml: (html) => html.split('__SITE_URL__').join(urlSitio)
});

// En desarrollo la API no abre un puerto propio: escucha en una tubería local (named pipe en Windows,
// socket de archivo en Linux/Mac) y Vite le reenvía /api. Así el único puerto abierto es el 5173. El nombre
// lleva el número de proceso de Vite, para que dos ramas abiertas a la vez no se crucen.
const tuberiaApi = process.platform === 'win32'
    ? `\\\\.\\pipe\\planet-api-${process.pid}`
    : join(tmpdir(), `planet-api-${process.pid}.sock`);

// Vite se reinicia solo cuando cambia esta configuración, dentro del mismo proceso: la API que ya está
// corriendo se guarda aquí para no lanzar otra.
const compartido = globalThis as typeof globalThis & { __planetApi?: ChildProcess };

/** Apaga la API. En Windows hay que cerrar también los procesos que lanza `tsx watch`. */
function detenerApi(): void {
    const api = compartido.__planetApi;
    compartido.__planetApi = undefined;
    if (!api?.pid || api.exitCode !== null) return;
    if (process.platform === 'win32') {
        // taskkill por su ruta en la carpeta de Windows, no por el PATH: así no corre otro programa con ese nombre.
        const taskkill = join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'taskkill.exe');
        spawnSync(taskkill, ['/pid', String(api.pid), '/t', '/f'], { stdio: 'ignore' });
    } else {
        api.kill();
    }
}

/**
 * En desarrollo, arranca la API (apps/server, con tsx watch) junto con Vite, para
 * que con solo levantar la web en 5173 el login y demás llamadas a /api funcionen.
 */
function arrancarApi(): Plugin {
    return {
        name: 'planet-arrancar-api',
        apply: 'serve',
        configureServer() {
            if (compartido.__planetApi) return;
            const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');
            // PORT con la ruta de la tubería: manda sobre el PORT de apps/server/.env.
            compartido.__planetApi = spawn(process.execPath, [tsxCli, 'watch', 'src/index.ts'], {
                cwd: serverDir,
                stdio: 'inherit',
                env: { ...process.env, PORT: tuberiaApi }
            });
            // La API se apaga solo al cerrar `npm run dev`.
            process.once('exit', detenerApi);
            process.once('SIGINT', () => { detenerApi(); process.exit(); });
            process.once('SIGTERM', () => { detenerApi(); process.exit(); });
        }
    };
}

export default defineConfig({
    plugins: [sitioUrl(), arrancarApi(), paginasLegales()],
    root: '.',
    // Rutas relativas en el build para que dist/ funcione desde cualquier
    // servidor estático (Live Server, Express, Nginx).
    base: './',
    publicDir: 'public',
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        // El JavaScript y el CSS se traducen para que funcionen también en equipos de hace algunos
        // años (iPhone con iOS 13, Samsung Internet, Firefox ESR), no solo en la última versión.
        target: ['es2019', 'safari13', 'chrome80', 'edge88', 'firefox78'],
        cssTarget: ['safari13', 'chrome80', 'edge88', 'firefox78'],
        rollupOptions: {
            // Sitio multi-página: landing (index), cotizador, login y los
            // paneles internos por rol.
            input: {
                main: 'index.html',
                cotizador: 'cotizador.html',
                login: 'login.html',
                cambiarPassword: 'cambiar-password.html',
                panelAdmin: 'panel-admin.html',
                panelSecretaria: 'panel-secretaria.html',
                panelLogistica: 'panel-logistica.html',
                cotizaciones: 'cotizaciones.html',
                empleados: 'empleados.html',
                eventos: 'eventos.html',
                pagos: 'pagos.html',
                eventosProceso: 'eventos-proceso.html',
                eventosProgramados: 'eventos-programados.html',
                consulta: 'consulta.html',
                consultaCliente: 'consulta-cliente.html',
                cotizacionesDefinitivas: 'cotizaciones-definitivas.html',
                pqrsAdmin: 'pqrs-admin.html',
                logisticaEventos: 'logistica-eventos.html',
                inventario: 'inventario.html',
                inventarioElemento: 'inventario-elemento.html',
                galeria: 'galeria.html',
                servicios: 'servicios.html',
                nosotros: 'nosotros.html',
                ayuda: 'ayuda.html',
                contacto: 'contacto.html',
                // Páginas legales del sitio institucional, enlazadas desde el pie
                ...Object.fromEntries(PAGINAS_LEGALES.map((pagina) => [`legal-${pagina}`, `institucional/${pagina}.html`]))
            }
        }
    },
    server: {
        port: 5173,
        // Siempre el 5173: si está ocupado (otro `npm run dev` abierto), Vite avisa con un error
        // en vez de saltar en silencio a otro puerto.
        strictPort: true,
        // Con VITE_API_URL vacío la web llama a /api en su mismo origen; Vite lo
        // reenvía a la API por la tubería (así la cookie de sesión queda en localhost:5173).
        proxy: {
            // El tipo de Vite pide además host y port, que con socketPath no se usan.
            '/api': { target: { socketPath: tuberiaApi } as ProxyOptions['target'] }
        }
    }
});
