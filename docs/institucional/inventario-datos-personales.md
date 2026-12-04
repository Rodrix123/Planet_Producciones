# Inventario de datos personales del sistema

Lo que muestra el código sobre los datos personales que trata Planet Producciones, cómo se protegen
y qué falta. Se revisó el 2 de diciembre de 2026 en la rama `feature/auditoria-base-datos` (igual a
`main` más la auditoría de la base de datos) y se actualizó el 3 de diciembre con la Fase 2 de esa
auditoría; la revisión anterior fue la del 15 de octubre.

Sirve de base para la política de privacidad ([privacidad.html](../../apps/web/institucional/privacidad.html)),
la página de eliminación de datos ([eliminacion-datos.html](../../apps/web/institucional/eliminacion-datos.html))
y la futura verificación con Meta. Si el sistema cambia, hay que actualizar este inventario y esas páginas.

El código no muestra lo que se hace fuera del sistema: WhatsApp en el celular, hojas de cálculo,
papel, Google Drive. Eso lo confirma la dueña (preguntas 30 a 38 de la
[solicitud](solicitud-a-la-duena.md)).

## Qué cambió desde el 15 de octubre

- Los documentos, teléfonos, salarios y cuentas bancarias **se cifran** antes de guardarse (código en
  `main` desde el 1 de diciembre; ver «Cómo se protegen»).
- La nómina (`empleados`) es la tabla activa de los trabajadores, ya no una tabla anterior. El panel
  muestra el documento y la cuenta ocultos.
- El personal de eventos tiene cuenta **solo con su celular**, sin correo ni contraseña, para poder
  asignarlo a eventos.
- La base ya **no da permisos a las claves públicas** de Supabase (aplicado el 1 de diciembre).
- Hay cierre de sesión por inactividad, cambio de clave obligatorio, reglas de contraseña, límites de
  peticiones y registros de errores sin datos personales.
- El aplicativo se despliega en **Firebase App Hosting** (Google Cloud, Estados Unidos).
- El modelo de datos de WhatsApp ya está en la base real, vacío y sin integración.

## Datos por grupo

| Grupo | Datos | De dónde salen | Dónde quedan | Protección | Estado |
|---|---|---|---|---|---|
| Clientes que cotizan | Nombre, correo, teléfono o WhatsApp, documento (opcional), tipo de evento, ciudad, lugar o dirección, fecha y hora, servicios y valores | Cotizador ([cotizador.html](../../apps/web/cotizador.html)) y panel de cotizaciones | Supabase: `users` (el cliente) y `quote` (lo que dio en cada cotización); correo de aviso a gerencia | Teléfono y documento cifrados; nombre, correo y dirección sin cifrar | Activo |
| Clientes con contrato y pagos | Nombre, documento, datos del evento, valor; pagos (monto, método, referencia y comprobante); PDF del contrato y copia firmada | Paneles de contratos ([contratos.routes.ts](../../apps/server/src/routes/contratos.routes.ts)) y pagos | Supabase (`quote` con los datos del evento, `events` con el contrato, `transactions`); copia firmada en el disco del servidor (`contratos-firmados`); correo al cliente con copia a la administradora | Documento cifrado; copia firmada cifrada en el disco; pagos sin cifrar | Activo |
| PQRS | Nombre, correo, teléfono (opcional), mensaje, respuesta y quién respondió | Página de ayuda del aplicativo ([ayuda.html](../../apps/web/ayuda.html)) | Supabase (`pqrs`); aviso a secretaría; la respuesta va al correo de quien escribió | Teléfono cifrado; lo demás sin cifrar | Activo |
| Cuentas del panel (administración, secretaría y logística) | Nombre, correo, cargo, contraseña y días no disponibles | Panel «Cuentas de acceso» | Supabase Auth y `profiles`; el nombre queda en el historial de cotizaciones | Contraseña en Supabase Auth; cambio obligatorio en el primer ingreso | Activo |
| Nómina de trabajadores | Nombre, documento, teléfono, tipo de contrato, salario, banco, número de cuenta y si está activo | Panel de empleados ([empleados.routes.ts](../../apps/server/src/routes/empleados.routes.ts)) | Supabase (`empleados`) | Documento, teléfono, salario, banco y cuenta cifrados; la lista muestra el documento y la cuenta ocultos | Activo |
| Personal asignado a eventos | Celular, nombre, eventos y etapas en que trabaja, días no disponibles | Asignación de personal (panel del evento) | Supabase Auth (solo el celular), `profiles`, `event_staff` y `unavailability_users` | Sin cifrar | Activo. De las ausencias solo se guardan fechas, sin motivo ni diagnóstico |
| Convocatorias por WhatsApp | Celular del trabajador, estado del envío, identificador del mensaje, respuesta y hora; mensajes recibidos (celular, contenido y mensaje completo de Meta) | Modelo de datos ([0010_disponibilidad_personal_whatsapp.sql](../../supabase/migrations/0010_disponibilidad_personal_whatsapp.sql)) | Supabase (`convocatorias`, columnas de `event_staff`, `mensajes_whatsapp_entrantes`) | Sin cifrar; sin permisos públicos | Tablas creadas en Supabase y vacías (2 de diciembre). Integración aplazada: no hay envío real |
| Visitantes de la web institucional | Datos técnicos de la conexión, como la IP, que procesa el hosting | Cloudflare Pages ([configuracion-cloudflare-pages.md](configuracion-cloudflare-pages.md)) | Cloudflare | El sitio no tiene formularios, cookies propias ni analítica | Según el estado de publicación del sitio |

Hasta el 2 de diciembre, `profiles` tenía además tres columnas, `key`, `bank_account` y `"CC"`,
pensadas para datos bancarios y la cédula del personal sin cifrar. Estaban vacías y ningún código las
usaba. La Fase 1 de la auditoría de la base las retiró ese día, junto con 10 tablas sin uso (decisiones
D8 y D3 de [diagnostico-reorganizacion-2026-12-01.md](../base-de-datos/diagnostico-reorganizacion-2026-12-01.md)).

Hasta el 3 de diciembre, `events` repetía además el cliente, la dirección y el lugar del evento que ya
guarda `quote`, sin cifrar. La Fase 2 de la auditoría retiró esas copias ese día: los datos del evento
quedan solo en la cotización.

## Cómo se protegen

Medidas comprobadas en el código.

| Medida | Qué hace | Dónde | Estado |
|---|---|---|---|
| Cifrado de datos sensibles | El servidor cifra con AES-256-GCM, antes de guardarlos, los documentos y teléfonos de los clientes, el teléfono de las PQRS, y el documento, teléfono, salario, banco y cuenta de la nómina | [cifrado.ts](../../packages/db/src/cifrado.ts) | En el código desde el 1 de diciembre. En Supabase las columnas ya están listas, pero el 2 de diciembre no había ninguna fila cifrada: falta cifrar lo que ya existe (`npm run cifrar:datos`) y publicar la versión con cifrado |
| Contratos firmados | La copia firmada se guarda cifrada en el disco del servidor | [contratos.routes.ts](../../apps/server/src/routes/contratos.routes.ts) | Igual que el cifrado |
| Clave de cifrado | Vive fuera del repositorio (`CLAVE_CIFRADO_DATOS`). Sin ella el servidor no arranca; si se pierde, lo cifrado no se puede recuperar | [.env.example](../../apps/server/.env.example) | Cada entorno debe tener la misma clave, también el despliegue |
| Sin acceso público a la base | Las claves públicas de Supabase (`anon` y `authenticated`) no tienen permisos sobre ninguna tabla; RLS está activo en todas | Migración `20261201130000_sin_acceso_publico_a_tablas.sql` | Aplicada en Supabase (comprobado el 2 de diciembre) |
| Acceso según el cargo | Cada panel pide un rol. Logística no ve precios; solo la administradora edita cotizaciones, asigna personal y ve los datos completos de la nómina | Rutas del servidor (`requireRole`) | Activo |
| Sesión | Cookie `httpOnly` que caduca a las 8 horas; cierre a los 30 minutos sin uso; al salir o cambiar la contraseña se cierran las demás sesiones; protección contra peticiones falsificadas (CSRF) | [auth.ts](../../apps/server/src/auth.ts), [inactividad.ts](../../apps/web/src/shared/inactividad.ts) | Activo |
| Contraseñas | Deben cumplir reglas de contraseña segura; la persona debe cambiar la que le asignaron en su primer ingreso | [passwordSegura.ts](../../apps/server/src/passwordSegura.ts) | Activo |
| Límites de peticiones | Inicio de sesión: 8 intentos fallidos cada 15 minutos; cotizar: 40 por hora por IP; PQRS: 10 por hora; paneles: 300 por minuto | [limitador.ts](../../apps/server/src/limitador.ts) | Activo |
| Registros de errores | Se registran sin el detalle de la base, que copia valores reales | [manejadorErrores.ts](../../apps/server/src/manejadorErrores.ts) | Activo |
| Cabeceras de seguridad | HSTS, política de contenido (CSP), protección contra incrustar la página y sin caché en las respuestas con sesión | [cabecerasSeguridad.ts](../../apps/server/src/cabecerasSeguridad.ts) | Activo |

## Conservación y eliminación: lo que hace hoy el sistema

- **No hay borrado automático** de clientes, cotizaciones, PQRS, cuentas ni nómina.
- **Una tarea programada borra eventos.** Todos los días, la tarea `day_verification` de la base borra
  los eventos cuya fecha pasó hace más de 365 días y que no se confirmaron o no se pagaron completos.
  Con cada evento se borran sus pagos y su personal asignado. El primer borrado previsto es el 21 de
  octubre de 2027. Esto **contradice la sección 13 de la política**, que promete conservar lo que se
  debe guardar por obligaciones contables. El 2 de diciembre se decidió mantener la tarea sin cambios
  (decisión D4 de la auditoría de la base), así que hay que ajustar la política o revisar la tarea
  antes de esa fecha.
- **Borrar una cuenta** desde «Cuentas de acceso» borra también sus asignaciones y sus días no
  disponibles. Si la persona aparece en el historial de cotizaciones, en las PQRS o en los contratos,
  la cuenta no se puede borrar y la página explica por qué (decisión D11). Desactivar cuentas en vez
  de borrarlas, para conservar ese historial, queda como mejora a futuro.
- **Las solicitudes de eliminación** de la página «Eliminación de datos» se atenderían a mano en la
  base. El sistema no tiene cómo marcar datos con la leyenda «reclamo en trámite», que esa página
  promete.

## Proveedores que intervienen (dato G5)

| Proveedor | Para qué | Evidencia | Estado |
|---|---|---|---|
| Supabase | Base de datos y autenticación del sistema interno | `apps/server/.env.example` (`DATABASE_URL`, `SUPABASE_URL`), `apps/server/src/supabaseAdmin.ts` | Activo |
| Google Cloud (Firebase App Hosting) | Aloja el aplicativo y su servidor, que procesan todos los datos del sistema. Región `us-east4` (Virginia, Estados Unidos) | Despliegue automático de `main` en cada cambio | Activo para `main`. Falta confirmar con el equipo si es el servidor que usan los clientes |
| Google (Gmail) | Correos de cotizaciones, PQRS y contratos | `apps/server/.env.example` (`EMAIL_SERVICE=gmail`), `apps/server/src/mailer.ts` | Activo según la configuración de ejemplo. El equipo confirma el proveedor real |
| Cloudflare | Hosting de la web institucional y entrega de Font Awesome (cdnjs) | [configuracion-cloudflare-pages.md](configuracion-cloudflare-pages.md); [cabeza.html](../../apps/web/institucional/parciales/cabeza.html) | cdnjs ya se usa; el hosting, según la publicación |
| jsDelivr | SweetAlert2 en el aplicativo | Páginas del aplicativo | Solo en el aplicativo |
| Meta (WhatsApp Business Platform) | Enviar y recibir convocatorias | Migración 0010 | Aplazado, no activo |
| n8n | Automatizar ese envío | Rama `feature/disponibilidad-personal-whatsapp` | Aplazado, no activo. Falta saber si sería n8n en la nube o instalado por el equipo |
| Google Gemini | Inteligencia artificial | No aparece en el código | No activo |

## WhatsApp y la verificación con Meta

Lo que ya existe:

- La política explica el uso de WhatsApp (sección 4) y nombra a Meta y n8n como proveedores (sección 5).
- Hay una página de instrucciones para eliminar datos ([eliminacion-datos.html](../../apps/web/institucional/eliminacion-datos.html)) y términos y condiciones.
- El modelo de datos está en Supabase y vacío: la convocatoria, la respuesta de cada trabajador y los
  mensajes recibidos, que guardarían el celular, el texto y el mensaje completo que envía Meta.

Lo que falta en el sistema antes de activar WhatsApp:

1. **Registro del consentimiento.** No hay dónde guardar que cada trabajador aceptó recibir mensajes,
   cuándo y por qué medio.
2. **Plazo de conservación de los mensajes.** Los mensajes recibidos guardan el contenido y el mensaje
   completo de Meta sin fecha de borrado.
3. **«Reclamo en trámite».** No hay cómo marcar los datos de quien pide eliminarlos.
4. **Publicar** la política, los términos y la página de eliminación de datos en el dominio del sitio,
   y definir si n8n sería en la nube o propio, porque cambia la lista de proveedores.

Los requisitos exactos de la verificación de negocio y de la API de WhatsApp los fija Meta y cambian
con el tiempo: hay que comprobarlos en su documentación al iniciar el trámite.

## Lo que debe estar resuelto antes de publicar la política

La política promete cosas que hoy no se cumplen del todo. Corregirlas no es parte de la web
institucional, pero sí condición para publicarla:

1. **Datos personales en el repositorio público.** Sigue igual: la plantilla del contrato
   (`apps/server/src/pdf/contratoPdf.ts`) incluye el documento de la representante legal, la firma
   escaneada está en `apps/server/assets/` y `apps/server/src/scripts/seed-usuarios.ts` tiene nombres y
   correos del personal. La sección de seguridad no sería cierta mientras sigan publicados (Numeral 5).
2. **Autorización.** El pie del aplicativo ya enlaza la política, pero el cotizador, el formulario de
   PQRS y el contrato no tienen texto de autorización, y la política dice que la autorización se pide.
3. **WhatsApp.** Antes de activar las convocatorias hay que registrar que cada trabajador aceptó recibir
   esos mensajes (ver la sección anterior).
4. **Clave inicial.** Resuelto: la administradora asigna a cada cuenta una clave que debe cumplir las
   reglas de contraseña segura, y el sistema obliga a cambiarla en el primer ingreso.
5. **Minimización.** Resuelto: la nómina sí usa salario, banco y cuenta, ahora cifrados y ocultos en la
   lista, y las tres columnas vacías de `profiles` se retiraron el 2 de diciembre (Fase 1).
6. **Conservación.** La tarea que borra eventos y pagos se mantiene (decisión D4) y contradice la
   sección 13: hay que ajustar la política o revisar la tarea antes del 21 de octubre de 2027.
7. **«Reclamo en trámite».** La página de eliminación de datos lo promete y el sistema no lo permite.
8. **Cifrado.** Antes de mencionarlo en la política hay que publicar la versión con cifrado y cifrar los
   datos que ya existen.

## Cambios que necesita la política de privacidad

No se editó `privacidad.html`: es un texto legal en revisión ([notas-revision-juridica.md](notas-revision-juridica.md))
y algunos cambios dependen de confirmaciones. Lo que hay que cambiar, para que lo revisen el abogado y
la dueña:

| Sección | Cambio | Depende de |
|---|---|---|
| 5. Proveedores | Añadir «Google (Firebase App Hosting): alojamiento del sistema interno», que procesa los datos en Estados Unidos | Confirmar que es el servidor de producción |
| 12. Seguridad | Añadir que los documentos, teléfonos, salarios y datos bancarios se guardan cifrados y que la sesión se cierra tras 30 minutos sin uso | Publicar la versión con cifrado y cifrar los datos existentes |
| 13. Conservación | Con la tarea activa (decisión D4), decir que los eventos vencidos sin confirmar o sin pago completo se borran al año con sus pagos, o revisar la tarea antes del 21 de octubre de 2027 | El abogado y la dueña |
| Página de eliminación de datos | Mantener la promesa de marcar «reclamo en trámite» solo si el sistema lo permite, o describir cómo se hará a mano | Decisión del equipo |
