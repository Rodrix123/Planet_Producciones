# CLAUDE.md

Este archivo da contexto a Claude Code al trabajar en este repositorio.
Ver también `AGENTS.md` para convenciones generales del proyecto.

## Qué es este repo

Monorepo (`apps/web` + `apps/server`) del cotizador VIP de Planet
Producciones. Originado a partir de una app de una sola página (HTML +
JS + Express) migrada a esta estructura de monorepo en TypeScript.

`apps/web` es un sitio multi-página (Vite `rollupOptions.input`): `index.html`
(landing promocional), `cotizador.html` (cotizador VIP) y `login.html`
(interfaz de acceso, sin backend de autenticación todavía).

## Dónde vive cada cosa

| Necesito...                                   | Archivo                          |
|------------------------------------------------|-----------------------------------|
| Cambiar la landing / página promocional         | `apps/web/index.html` + `apps/web/src/landing.css` + `apps/web/src/home.ts` |
| Cambiar el catálogo de precios / los servicios de la cotización | Viven en la base (`inventory`, `inventory_variants`, `venue`, `transportation`; carga inicial con `npm run seed:catalogo`, `apps/server/src/scripts/seed-catalogo.ts`); los entrega `GET /api/catalogo` (`apps/server/src/routes/catalogo.routes.ts`) y el formulario lo arma `apps/web/src/shared/catalogoCotizacion.ts` |
| Cambiar el cálculo del total | `calcularDesdeCatalogo` en `apps/web/src/shared/catalogoCotizacion.ts` |
| Cambiar qué servicios se pueden pedir en varias unidades (selector de cantidad del cotizador y del detalle de la cotización) | `CATEGORIAS_CON_CANTIDAD` y `sePideEnCantidad` en `apps/web/src/shared/catalogoCotizacion.ts`; estilos `.selector-cantidad` / `.campo-servicio-fila` en `apps/web/src/style.css` |
| Cambiar las secciones del catálogo en el cotizador (Sonido, Iluminación y luces, Efectos...) y qué categorías reúne cada una | `SECCIONES_CATALOGO` en `apps/web/src/shared/catalogoCotizacion.ts`; estilos `.catalogo-seccion` / `.catalogo-indice` en `apps/web/src/style.css` |
| Cambiar la generación de PDF del navegador, o el guardado de la cotización junto con el evento en creación | `apps/web/src/main.ts` |
| Cambiar el Excel de la cotización (lo usan el cotizador y el panel de consulta) | `apps/web/src/shared/cotizacionExcel.ts` |
| Cambiar el directorio de clientes (solo lectura: directorio paginado > perfil del cliente con pestañas Eventos agendados / Cotizaciones sin evento > detalle de la cotización) | Directorio: `apps/web/consulta.html` + `apps/web/src/consulta.ts`; perfil: `apps/web/consulta-cliente.html?id=<cliente o sin-cliente>` + `apps/web/src/consulta-cliente.ts`; detalle: `consultaVistaDetalle.ts` + `consultaDetalle.ts`; paginación: `consultaPaginacion.ts`; estilos en `apps/web/src/consulta.css`; vista en la URL y reglas en `apps/web/src/shared/consultaDatos.ts`. Filtra, ordena y pagina el servidor: SQL en `apps/server/src/consultaClientes.ts`, endpoints `GET /api/consulta/clientes`, `/clientes/:id`, `/clientes/:id/registros` y `/clientes/:id/registros/:cotizacionId` en `apps/server/src/routes/consulta.routes.ts` |
| Cambiar los filtros de las listas de Cotizaciones y "En proceso" (buscar, estado, fecha del evento) | barra en `apps/web/cotizaciones.html` y `apps/web/eventos-proceso.html`; reglas en `apps/web/src/shared/filtrosCotizaciones.ts`; controles en `apps/web/src/shared/barraFiltros.ts`; estilos (compartidos con Clientes) en `apps/web/src/shared/filtrosLista.css` |
| Cambiar el formulario de nuevo evento (solo datos del evento; de ahí se pasa a cotizar) | `apps/web/src/eventos.ts` + `apps/web/src/borrador-evento.ts` |
| Cambiar los elementos adicionales de una cotización (lo que no sale de la bodega y se alquila o se consigue aparte: nombre, cantidad, precio al cliente, proveedor y costo) | tabla `quote_extra_items` (migración `20261107120000`); edición en `apps/web/src/cotizaciones.ts` y `apps/server/src/routes/cotizaciones.routes.ts`; validación en `apps/server/src/cotizacionEntrada.ts`; lista de carga en `apps/server/src/routes/logistica.routes.ts` |
| Cambiar el botón «+» de nueva cotización de la administradora, o el cotizador cuando se abre dentro de su panel | botón en `apps/web/cotizaciones.html` y `.btn-expandible` en `apps/web/src/shared/panelRail.css`; modo panel (`dentroDelMarco`) en `apps/web/src/main.ts` y `apps/web/src/cotizador-pasos.ts`; reglas `.en-marco` en `apps/web/src/sitio.css` |
| Cambiar cómo se guarda un evento nuevo (evento + cotización + servicios) | `packages/db/src/eventos.ts` |
| Cambiar cómo se guarda el precio de una cotización (precio por línea, transporte y ajuste; desde la Fase 3, migración `20261203160000`, el total es la suma de lo guardado y lo mantiene la base), qué cotizaciones están en firme o el aviso de cambio de precio del catálogo | migración `packages/db/supabase/migrations/20261203160000_precio_guardado_por_linea.sql` (triggers y `cotizacion_congelada`); `PUT /:id/items` y `POST /:id/precio-revisado` en `apps/server/src/routes/cotizaciones.routes.ts`; marca, aviso y pregunta del total en `apps/web/src/shared/cambioPrecio.ts` + `.css`; historial en `apps/web/src/shared/historialCotizacion.ts`; pruebas `apps/server/test/precios-cotizacion.test.ts` |
| Cambiar dónde se lee la logística del evento (fecha, hora, lugar, cliente y transporte viven solo en `quote` desde la Fase 2, migración `20261203120000`) o la regla del lugar y la dirección | `apps/server/src/lugarEvento.ts` (la usan cotizaciones, consulta, logística, contratos y asignaciones) y `datosDelEvento` en `packages/db/src/eventos.ts` |
| Cambiar el panel del evento (Asignar personal: pestañas Horarios, Personal y Resumen) y el horario de cada actividad (Carga, Organización y Desmonte: seis columnas de `events`, migración `20261130110000`) | `apps/web/src/panel-evento.ts`, `horarios-evento.ts`, `asignacion-personal.ts`, `resumen-evento.ts` (tarjetas por actividad en `shared/tarjetaActividad.ts`); cálculos en `apps/web/src/shared/horarioEvento.ts`; `PUT /api/eventos/:id/horarios` en `apps/server/src/asignaciones/` (`guardarHorarios`) |
| Instalar la base de datos completa desde cero, saber qué migraciones tiene Supabase o añadir una migración nueva (orden de las dos carpetas, migraciones solo de producción, reconciliación con Supabase) | `docs/base-de-datos/instalacion.md`; reconciliación `packages/db/supabase/migrations/20261202120000_reconciliar_esquema_con_supabase.sql`; pruebas `apps/server/test/instalacion-proyecto.test.ts` (ruta en `test/helpers/instalacionProyecto.ts`) |
| Instalar o actualizar la base del módulo de personal (orden de las migraciones, protección de asignaciones, permisos) | `docs/base-de-datos/modulo-personal.md`; migraciones `supabase/migrations/0010`–`0014`; pruebas `apps/server/test/instalacion-personal.test.ts` (ruta en `test/helpers/instalacionPersonal.ts`) |
| Cambiar el menú de inventario (tipo > elemento > variante > unidad física, solo lectura) | `apps/web/inventario.html` + `apps/web/src/inventario.ts` + `apps/web/src/inventario.css`; consulta en `packages/db/src/inventario.ts` y endpoint `GET /api/inventario` en `apps/server/src/index.ts` |
| Cambiar el menú de pagos (eventos confirmados sin pagar / pagados, registro manual de pagos con paso de confirmación) | `apps/web/pagos.html` + `apps/web/src/pagos.ts` + `apps/web/src/pagos.css`; consultas en `packages/db/src/pagos.ts` y endpoints `GET/POST /api/pagos` en `apps/server/src/routes/pagos.routes.ts` |
| Cambiar estilos del cotizador                   | `apps/web/src/style.css`          |
| Cambiar la letra del sitio o los arreglos para que se vea igual en todos los navegadores (Safari, Samsung, Firefox, celular) | `apps/web/src/shared/base.css` (lo carga `style.css`); prefijos automáticos con `apps/web/postcss.config.cjs` y la lista de navegadores en `browserslist` de `apps/web/package.json` |
| Cambiar la ventana de las listas desplegables (`<select>`) en computador | `apps/web/src/shared/listaDesplegable.ts` + `.css` (en celular se deja el selector del teléfono) |
| Cambiar los paneles de los 3 roles (menú lateral fijo + inicio + página elegida dentro de un marco) o qué secciones ve cada rol | contenedores `apps/web/panel-admin.html`, `panel-secretaria.html`, `panel-logistica.html`; secciones por rol en `PANELES` de `apps/web/src/shared/marco.ts`; lógica común en `apps/web/src/shared/panelMarco.ts`. La lista de eventos del jefe de logística vive en `apps/web/logistica-eventos.html` + `apps/web/src/logistica-eventos.ts` |
| Cambiar el menú ☰ de los paneles en celular | `apps/web/src/shared/menuPanel.ts` + `.css` (convierte el `.panel-rail` de cada panel) |
| Cambiar márgenes y filtros de los paneles en celular | `apps/web/src/shared/panelMovil.css` (lo carga `shared/layout.ts` en todos los paneles, incluidos los de secretaría y logística) |
| Cambiar el aspecto común de los paneles (menú lateral, panel deslizante, ventanas emergentes, botones y filtros) | `apps/web/src/shared/panelBase.css`, que importan al principio `apps/web/src/panel.css` (eventos, inventario y pagos) y `apps/web/src/shared/panelRail.css` (el resto de los paneles); lo propio de cada grupo sigue en su hoja. `.panel-main`, `.btn-guardar` y `.btn-peligro` están en las dos a propósito: tienen que ir después de reglas propias de cada hoja |
| Cambiar la página de login                      | `apps/web/login.html` + `apps/web/src/login.ts` |
| Cambiar el endpoint de la API / envío de correo | `apps/server/src/index.ts`        |
| Cambiar el PDF/Excel generado en servidor       | `apps/server/src/index.ts`        |
| Variables de entorno del backend                | `apps/server/.env`                |
| Cambiar las reglas de contraseña (largo, comunes, personales) | `apps/server/src/passwordSegura.ts` (decide) y su copia para avisar al escribir en `apps/web/src/shared/passwordSegura.ts` |
| Cambiar el cierre de sesión por inactividad (30 min, aviso a los 28) | `apps/web/src/shared/inactividad.ts` + `.css` (se activa en `exigirSesion` de `apps/web/src/shared/api.ts`) |
| Cambiar cabeceras de seguridad (caché, HSTS, clickjacking) | `apps/server/src/cabecerasSeguridad.ts` (la usan `index.ts` y el servidor de pruebas) |
| Cambiar qué datos se guardan cifrados en la base (documentos, teléfonos, cuentas, salarios, contratos firmados) o la clave | `packages/db/src/cifrado.ts` (AES-256-GCM, clave `CLAVE_CIFRADO_DATOS` en `apps/server/.env`); se cifra al escribir y se descifra al leer en `empleados.routes.ts`, `cotizaciones.routes.ts`, `consulta.routes.ts`, `contratos.routes.ts`, `pqrs.routes.ts`, `asignaciones/servicio.ts` y `packages/db/src/eventos.ts`; datos existentes: `npm run cifrar:datos` (`apps/server/src/scripts/cifrar-datos.ts`, con `--simular` y `--revertir`) |
| Cambiar la política de seguridad de contenido (CSP: de dónde se cargan scripts, estilos, letras) | `POLITICA_CONTENIDO` en `apps/server/src/cabecerasSeguridad.ts` y la misma en `apps/web/nginx.conf` (la prueba `test/cabeceras.test.ts` exige que coincidan y que no haya JavaScript en línea en los HTML) |
| Cambiar el cierre de sesión en el servidor (al salir o cambiar la contraseña se invalidan las sesiones abiertas) | `cerrarSesionesAnteriores` en `apps/server/src/auth.ts` (guarda `sesiones_desde` en `app_metadata` de Supabase Auth) y su lectura en `apps/server/src/cuentaSesion.ts` |
| Cambiar qué datos de la nómina salen ocultos en la lista | `ocultarDato` / `mapEmpleadoLista` en `apps/server/src/routes/empleados.routes.ts`; los completos salen de `GET /api/empleados/:id` |

## Reglas para este repo

- No traducir ni cambiar los textos existentes en español.
- No cambiar el diseño visual (paleta naranja/oscura) salvo pedido expreso.
- Mantener la lógica de cálculo de precios idéntica salvo pedido expreso.
- Cualquier nueva dependencia debe añadirse al `package.json` del workspace
  correspondiente (`apps/web` o `apps/server`), no al root, salvo que sea
  una herramienta de tooling compartida.
-No hagas ninguna accion de github sina autorizacion primero
-No crees nuevas tablas en la base de datos sin primero tener autorizacion
- No modifiques la tabals existenetes sin previa autorizacion
- No insertes nuevos datos sin previa autorizacion

