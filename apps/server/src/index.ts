// Punto de entrada del servidor: configura Express, monta las rutas de cada módulo y arranca.
// Rutas públicas (sin sesión): /api/catalogo, POST /api/cotizaciones y POST /api/pqrs, que usa la
// página para clientes. El resto exige sesión y un rol (ver auth.ts).

import 'dotenv/config';
import { rmSync } from 'node:fs';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import { pool } from './db';
import { configurarCuentas, cuentasDeLaBase } from './cuentaSesion';
import { protegerCsrf } from './csrf';
import { cabecerasDeSeguridad, sinCacheConSesion } from './cabecerasSeguridad';
import { authRouter } from './routes/auth.routes';
import { cotizacionesRouter } from './routes/cotizaciones.routes';
import { empleadosRouter } from './routes/empleados.routes';
import { contratosRouter } from './routes/contratos.routes';
import { logisticaRouter } from './routes/logistica.routes';
import { catalogoRouter } from './routes/catalogo.routes';
import { pqrsRouter } from './routes/pqrs.routes';
import { inventarioRouter } from './routes/inventario.routes';
import { cuentasAccesoRouter } from './routes/cuentasAcceso.routes';
import { panelRouter } from './routes/panel.routes';
import { eventosRouter } from './routes/eventos.routes';
import { asignacionesRouter, horariosRouter } from './routes/asignaciones.routes';
import { pagosRouter } from './routes/pagos.routes';
import { crearConsultaRouter } from './routes/consulta.routes';
import { manejadorErrores } from './manejadorErrores';
import { CARPETA_ASSETS, CARPETA_WEB } from './rutas';
import { verificarClaveCifrado } from '@my-app/db/cifrado';

// Sin la clave de cifrado de los datos sensibles (documentos, teléfonos, cuentas, salarios) el servidor
// no arranca: mejor no funcionar que guardar esos datos sin cifrar o no poder leerlos.
verificarClaveCifrado();

// Red de seguridad: en Node 18+ un rechazo de promesa no manejado (fuera de una ruta
// Express, p.ej. en un .then()/.catch() que se nos escapó) termina el proceso completo
// por defecto. Para una app interna de 3 usuarios, es mejor registrar el error y seguir
// funcionando que tumbar la app entera para todos por un solo fallo puntual.
process.on('unhandledRejection', (reason) => {
    console.error('Rechazo de promesa no manejado:', reason);
});
process.on('uncaughtException', (err) => {
    console.error('Excepción no capturada:', err);
});

// Configuración general. CORS solo deja pasar al frontend (WEB_ORIGIN) y permite la cookie de sesión.
const app = express();
// Detrás de nginx o un balanceador, la IP real del visitante viene en X-Forwarded-For (la usan los límites de peticiones).
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
app.disable('x-powered-by');
// Cabeceras de seguridad de todas las respuestas (ver cabecerasSeguridad.ts).
app.use(cabecerasDeSeguridad);
app.use(cors({ origin: process.env.WEB_ORIGIN || 'http://localhost:5173', credentials: true }));
// Respuestas JSON y archivos estáticos comprimidos: el catálogo, por ejemplo, baja de ~18 KB a ~3 KB.
app.use(compression());
app.use(express.json());
app.use(cookieParser());
// Con sesión, la API no deja guardar sus respuestas en la caché del navegador (datos privados).
app.use('/api', sinCacheConSesion);
// Quien tiene sesión debe demostrar que la petición sale de nuestra web antes de modificar algo.
app.use(protegerCsrf);
// Archivos públicos del servidor (logo).
app.use(express.static(CARPETA_ASSETS));
// Sirve el frontend compilado (apps/web/dist) para abrir la app en http://localhost:PORT
// Sirve el frontend compilado (apps/web/dist) para abrir la app completa desde el servidor.
app.use(express.static(CARPETA_WEB));

// En cada petición con sesión se comprueba que la cuenta siga existiendo y cuál es su rol.
configurarCuentas(cuentasDeLaBase(pool));

// Cada módulo de la aplicación tiene su archivo en routes/.
app.use('/api/auth', authRouter);
app.use('/api/catalogo', catalogoRouter);
app.use('/api/cotizaciones', cotizacionesRouter);
app.use('/api/empleados', empleadosRouter);
app.use('/api/contratos', contratosRouter);
app.use('/api/logistica', logisticaRouter);
app.use('/api/pqrs', pqrsRouter);
app.use('/api/inventario', inventarioRouter);
app.use('/api/cuentas-acceso', cuentasAccesoRouter);
app.use('/api/panel', panelRouter);
// Antes que /api/eventos: personal asignado a cada evento (historia de usuario 2)
app.use('/api/eventos/:eventoId/personal', asignacionesRouter);
app.use('/api/eventos/:eventoId/horarios', horariosRouter);
app.use('/api/eventos', eventosRouter);
app.use('/api/pagos', pagosRouter);
app.use('/api/consulta', crearConsultaRouter(pool));

// Siempre al final: recoge los errores de todas las rutas anteriores.
app.use(manejadorErrores);

// Arranque del servidor. Compilada o sola, la API usa el 5173; el hosting manda su propio PORT.
const PORT = process.env.PORT || 5173;
// En desarrollo, Vite pasa en PORT la ruta de una tubería local en vez de un número (apps/web/vite.config.ts).
const sinPuerto = Number.isNaN(Number(PORT));
// En Linux/Mac, al reiniciar (tsx watch) queda el archivo del socket anterior y hay que quitarlo.
if (sinPuerto && process.platform !== 'win32') rmSync(String(PORT), { force: true });
app.listen(PORT, () => {
    console.log(sinPuerto
        ? 'API iniciada sin puerto propio: se usa a través de la web (Vite).'
        : `Servidor iniciado en http://localhost:${PORT}`);
    // Abre la primera conexión a la base ya, para que la primera persona que entre no espere el handshake.
    pool.query('select 1').catch((error: Error) => console.error('No se pudo conectar con la base de datos al arrancar:', error.message));
});
