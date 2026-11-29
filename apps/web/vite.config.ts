import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const serverDir = fileURLToPath(new URL('../server', import.meta.url));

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
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(api.pid), '/t', '/f'], { stdio: 'ignore' });
    else api.kill();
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

export default defineConfig(({ mode }) => {
    // Solo para `vite preview`, que no arranca la API: reenvía al PORT de apps/server/.env (la API
    // compilada, con `npm start`).
    const serverEnv = loadEnv(mode, serverDir, '');
    const apiCompilada = `http://localhost:${Number(serverEnv.PORT) || 3000}`;

    return {
        plugins: [sitioUrl(), arrancarApi()],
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
                    cotizacionesDefinitivas: 'cotizaciones-definitivas.html',
                    pqrsAdmin: 'pqrs-admin.html',
                    inventario: 'inventario.html',
                    inventarioElemento: 'inventario-elemento.html',
                    galeria: 'galeria.html',
                    servicios: 'servicios.html',
                    nosotros: 'nosotros.html',
                    ayuda: 'ayuda.html',
                    contacto: 'contacto.html'
                }
            }
        },
        server: {
            port: 5173,
            // Siempre el 5173: si está ocupado (otro `npm run dev` abierto), Vite avisa con un error
            // en vez de saltar en silencio al 5174.
            strictPort: true,
            // Con VITE_API_URL vacío la web llama a /api en su mismo origen; Vite lo
            // reenvía a la API (así la cookie de sesión queda en localhost:5173).
            proxy: {
                // socketPath manda: host y port solo completan lo que pide el tipo y no se usan.
                '/api': { target: { host: 'localhost', port: 80, socketPath: tuberiaApi } }
            }
        },
        preview: {
            proxy: {
                '/api': { target: apiCompilada, changeOrigin: true }
            }
        }
    };
});
