# Base de datos de Planet Producciones: diagnóstico actualizado y plan de reorganización

**Fecha:** 1 de diciembre de 2026; actualizado el 2 de diciembre con las consultas del Anexo A2, las decisiones D9 y D2, el cierre de la Fase 0 y las decisiones D3, D4, D8 y D11 y la aplicación de la Fase 1 en Supabase; el 3 de diciembre, con la Fase 2 preparada y aplicada en Supabase y la Fase 3 preparada y aplicada en Supabase, con la decisión D6 revisada · **Rama:** `feature/auditoria-base-datos` (igual a `main` en `24421a8`, después de la fusión del PR #43)
**Historia de usuario:** «Organización y reducción de redundancias de la base de datos» (responsabilidad individual).
**Reemplaza a:** la versión de la mañana del 1-dic y el informe «Base de datos de Planet Producciones: diagnóstico y propuesta de reorganización» (28-nov-2026).

> **Cómo se trabajó con la base real.** Nunca se consultó directamente: las cifras de la base son conteos que midió el usuario con consultas de solo lectura, y las migraciones las aplicó él en el SQL Editor (la Fase 1 el 2-dic, y las Fases 2 y 3 el 3-dic). Cada fase de implementación requiere tu aprobación (CLAUDE.md lo exige para crear o modificar tablas e insertar datos).

## Resumen

**Lo prioritario:**
- **Fase 3 aplicada en Supabase el 3-dic.** Cada cotización guarda lo que cobra por cada parte: `quote_items.precio`, `quote.transporte_precio` y `quote.ajuste_total`, la parte del total que sus partes no explican. Desde ahí el total es la suma de lo guardado y lo mantiene la base. Corrige H3 y H10: sus regresiones ya pasan. D6 cambió el 3-dic: si cambia un precio del catálogo o de un transporte, cambia en todas las cotizaciones salvo las que están en firme (contrato enviado, evento definitivo, algún pago o canceladas). El cambio queda en el historial, con un aviso en el detalle y una marca en la lista hasta que la administradora lo da por visto. La migración `20261203160000_precio_guardado_por_linea.sql` no cambió ningún total, y las cinco verificaciones dieron lo esperado [U]. **Falta publicar el código** (rama local `feature/bd-fase3-precios`, que incluye el de la Fase 2): el código anterior cuenta dos veces un cambio de transporte y deja descuadrado el total de «Nuevo evento».
- **Fase 2 aplicada en Supabase el 3-dic.** La logística del evento (fecha, hora, tipo, lugar, cliente y transporte) vive solo en `quote`: el servidor ya no lee ni escribe esas columnas de `events`, y la migración `20261203120000_logistica_solo_en_quote.sql` copia a `quote` lo que el evento tenía distinto (D5), hace que la tarea `day_verification` y la regla de fecha máxima lean la fecha de la cotización con la misma regla (D4) y elimina las 9 columnas de `events`. Corrige H2: su prueba de regresión ya pasa. Decidido el 3-dic: todo en una sola migración. Antes se exportaron a CSV `events` y `quote` y se comprobó que nada más en la base usaba esas columnas; las cuatro verificaciones dieron lo esperado [U]. **Falta fusionar y publicar el código:** la versión en línea todavía lee las columnas eliminadas (sección 9, Fase 2).
- **Resuelto el 2-dic: la versión de migración duplicada (N1).** La migración de horarios pasó de `20261130120000` a `20261130110000`, así que ya no coincide con `20261130120000_rls_en_config.sql` (D9).
- **Fase 1 aplicada en Supabase el 2-dic.** La migración `20261202130000_limpieza_fase1.sql` eliminó las 10 tablas sin uso y la vista (D3), retiró las tres columnas vacías de `profiles` (D8) y agregó las restricciones que el código da por hechas. Antes se exportaron a CSV `components` e `inventory_components`. Las tres verificaciones dieron lo esperado [U]. La base pasó de 32 a 22 tablas. El trigger roto de `quote_items` (H10) pasó a la Fase 3, y la tarea de borrado se mantiene (D4).
- **Fase 0 terminada el 2-dic.** Todas las pruebas del servidor corren ahora sobre la base instalada con las migraciones reales: se eliminaron los 4 esquemas escritos a mano. Los 4 casos del diagnóstico tienen su prueba de regresión, pendiente de la fase que los corrige. El siguiente paso es la Fase 1, que necesita las decisiones D3, D4, D8 y D11.
- **Resuelto el 2-dic: una sola fuente del esquema (D2).** Todo el proyecto se puede instalar desde cero con las migraciones reales, y la base resultante es igual a la de Supabase salvo las tres columnas sin uso de `profiles` (D8). Lo garantizan una migración de reconciliación que no cambia nada en Supabase, la guía `docs/base-de-datos/instalacion.md` y la prueba `instalacion-proyecto.test.ts`.
- **Una tarea programada borrará eventos con sus pagos (H4), aunque no antes del 21-oct-2027.** En `cron.job` está activa la tarea `day_verification`, que todos los días ejecuta `event_quote_verification()`. Esa función borra los eventos cuya fecha pasó hace más de 365 días (el valor de `fecha_maxima_separacion_evento`) y que no se confirmaron o no se pagaron completos, y con ellos, en cascada, sus **pagos** y su **personal asignado**. Hoy 4 eventos la cumplirían con el tiempo, uno con pagos y otro con personal; el primero, el 21-oct-2027. La función es un borrador que nunca se terminó. Por decisión D4 (2-dic), la tarea se mantiene sin cambios.

**Lo que aclararon las mediciones del 1 y el 2 de diciembre (sección 1.4):**
- **La base está más limpia de lo previsto.** 8 de las 10 tablas candidatas están vacías, `profiles.key/bank_account/"CC"` no tienen datos, no hay duplicados que impidan las restricciones nuevas y `total_paid` cuadra con los pagos en todos los eventos.
- **La logística duplicada (H2) casi no tiene conflictos.** Solo **2 fechas** difieren entre `events` y `quote`, y todas las pantallas ya muestran la del evento. La Fase 2 es, sobre todo, trabajo de código.
- **`components` (35 filas) e `inventory_components` (40) sí tienen datos,** pero son una tercera copia, menos precisa, de lo que incluye cada servicio, que ya está en `inventory_variants.detailed_description`. Siguen siendo candidatas a eliminar, con archivo previo.
- **El problema del total (H3) se concentra en las cotizaciones sin desglose.** Las 7 cotizaciones con servicios guardados cuadran exactamente con los precios vigentes, porque los precios no han cambiado desde octubre. Las 8 que no cuadran están entre las 9 que no tienen servicios guardados (8 de octubre y 1 de noviembre). La Fase 3 puede llenar el precio de las 7 con exactitud y debe hacerse antes del primer cambio de precios del catálogo.

**Lo que cambió en `main` por el trabajo de seguridad (PR #44 y #46):**
- RLS en `config`.
- Cifrado AES-256-GCM de documentos, teléfonos, cuentas bancarias y salarios. La migración que deja esas columnas como `text` ya está aplicada en Supabase, pero todavía no hay ninguna fila cifrada.
- Una migración que quita todos los permisos de `anon` y `authenticated` sobre las tablas, ya aplicada en Supabase.

Consecuencias para esta historia: N6 queda resuelto; N5 deja de aplicar, porque nombres y correos no se cifran; y H7 ya no bloquea el cifrado, porque la unión nómina-cuenta se hace en el servidor, descifrando. Por eso `empleados.profile_id` pasa a ser una mejora opcional.

## Cómo leer las evidencias

| Marca | Significado |
|---|---|
| **[C]** | Comprobado en el código o los archivos del repositorio, con ruta y línea, en `24421a8`. |
| **[E]** | Comprobado en la exportación de metadatos de Supabase del 30-nov (`diagnostico_supabase/`, fuera de Git). Es estructura, no datos. |
| **[P]** | Comprobado con una prueba ejecutada el 1-dic sobre PGlite en memoria, con el servidor real y datos sintéticos. |
| **[U]** | Dato agregado que midió el usuario en Supabase el 1 y el 2 de diciembre con las consultas de solo lectura de los anexos A y A2 (conteos, sin datos personales). |
| **[H]** | Hipótesis o dato pendiente de verificar en la base real. |

Ojo: la exportación es anterior a la aplicación de la 0013, la 0014 y las migraciones de cifrado. Por ejemplo, ahí `event_staff.convocatoria_id` todavía aparece en `CASCADE`, y hoy es `RESTRICT` [U].

---

## 1. Diagnóstico actualizado

### 1.1 Estado de Git y ramas

- **Rama de esta historia** [C]: `feature/auditoria-base-datos`. Salió de `feature/asignacion-personal` después de integrarle `main` (commit `81cda1f`) y avanzó hasta `main` (`24421a8`). Por ahora su único cambio propio es este informe.
- **Ya en `main`** [C]:
  - PR #43 (`feature/asignacion-personal`): migraciones 0010-0014, horarios por actividad y directorio de clientes. Al integrarlo, el descifrado de la consulta de clientes pasó a `consultaClientes.ts`, con su prueba.
  - PR #44 (`seguridad`): RLS en `config` y nómina con datos ocultos en la API.
  - PR #46 (`seguridad-y-diseno`): cifrado de datos sensibles (`packages/db/src/cifrado.ts` y el script `npm run cifrar:datos`), migraciones `20261201120000_columnas_para_datos_cifrados` y `20261201130000_sin_acceso_publico_a_tablas`, y cabeceras de seguridad.
  - PR #42 (`feature/proteccion-datos-clientes`): CSRF, sesión vigente, límites de peticiones y SRI.
- **Fuera de `main`**: `feature/disponibilidad-personal-whatsapp` (flujo de WhatsApp, aplazado indefinidamente).
- **Despliegue** [C]: la publicación automática de `main` falla en la construcción desde la fusión del PR #46; el registro del error solo se ve en la consola del servicio de hosting. Además, desde ese PR el servidor no arranca sin `CLAVE_CIFRADO_DATOS` (`apps/server/src/index.ts:35`). No es un problema de la base, pero las fases 2 y 3 cambian código y necesitan un despliegue que funcione.

### 1.2 Inventario de tablas

La base real tenía **32 tablas** en `public` [E], todas con RLS activo [E]; desde la Fase 1 (2-dic) tiene **22** [U]. Las crean:

| Origen | Tablas |
|---|---|
| `packages/db/supabase/migrations/20260925150600_esquema.sql` | 25: `components`, `config`, `dispatch`, `dispatch_audit`, `dispatch_items`, `dispatch_stock_items`, `event_staff`, `events`, `inventory`, `inventory_components`, `inventory_variants`, `package`, `package_items`, `profiles`, `quote`, `quote_items`, `role`, `stock`, `transactions`, `transportation`, `unavailability_inventory`, `unavailability_users`, `users`, `vehicles`, `venue` |
| `20261107120000_elementos_adicionales_en_cotizacion.sql` | `quote_extra_items` |
| `supabase/migrations/0004`, `0008`, `0009` | `quote_historial`, `pqrs`, `empleados` |
| `supabase/migrations/0010` | `convocatorias`, `mensajes_whatsapp_entrantes` |
| `20261202120000_reconciliar_esquema_con_supabase.sql` | `"PriceVariants"`, en una base nueva. En Supabase ya existía, creada desde el panel; las migraciones `20261012130000` y `20261012140000` la llenan y la modifican [C] |

Las migraciones de seguridad no crean tablas: cambian tipos de columna, permisos y políticas.

Uso de cada tabla en el código [C], buscado en `apps/server/src`, `apps/web/src`, `packages/db/src` y `apps/web/institucional`, sin contar el SQL de las migraciones. Se midió en `8af5634`; desde entonces `main` añadió `apps/server/src/scripts/cifrar-datos.ts`, que lee y reescribe `users`, `quote`, `empleados` y `pqrs`, y ninguna tabla nueva en uso.

| Tabla | Archivos | Dónde |
|---|---:|---|
| `quote`, `events`, `profiles`, `inventory_variants` | 7 c/u | Cotizaciones, contratos, logística, panel, consulta, asignaciones, `eventos.ts` |
| `venue` | 8 | Catálogo, cotizaciones, consulta, contratos, logística, asignaciones |
| `inventory`, `role`, `transportation` | 6 c/u | Catálogo, cotizaciones, inventario, cuentas, asignaciones |
| `"PriceVariants"`, `users` | 5 c/u | Catálogo, cotizaciones, inventario, consulta, `eventos.ts` |
| `quote_items` | 4 | Cotizaciones, contratos, logística, `eventos.ts` |
| `quote_extra_items` | 3 | Cotizaciones, contratos, logística |
| `quote_historial`, `pqrs`, `empleados`, `event_staff`, `unavailability_users` | 2 c/u | Cotizaciones, contratos, panel, PQRS, empleados, asignaciones |
| `config`, `convocatorias`, `stock`, `transactions` | 1 c/u | `eventos.ts`, asignaciones (solo lee convocatorias), inventario, `pagos.ts`; `config` también la leen 3 triggers de la base |
| `mensajes_whatsapp_entrantes` | 0 | Solo en la rama de WhatsApp |
| `components`, `inventory_components`, `vehicles`, `package`, `package_items`, `dispatch`, `dispatch_audit`, `dispatch_items`, `dispatch_stock_items`, `unavailability_inventory`, vista `events_dispatch` | **0 en las 59 ramas** | Solo aparecen en archivos SQL |

### 1.3 Dependencias introducidas por los trabajos recientes

| Trabajo | Objetos de base que introduce o de los que depende | Efecto en esta reorganización |
|---|---|---|
| **Asignación de personal** (0011-0014, 20261130110000; en `main`) | `role` «trabajador»; `events.hora_fin` y 6 columnas de horario por actividad; `event_staff.etapas` con su `CHECK`; `quote.hour`; `profiles.correo` opcional; `CHECK` de `empleados`; FK de convocatoria en `RESTRICT`; políticas mínimas de `event_staff`. Lee fecha, hora y lugar de `events` y `quote` con `coalesce` (`asignaciones/servicio.ts:219-241`) y une la nómina con `auth.users` por teléfono, descifrándolo en el servidor (`:271-292`) [C] | La Fase 2 cambia sus lecturas de fecha y lugar. Los horarios por actividad y `hora_fin` **se quedan en `events`**: son propios del evento. Su ruta de instalación (`apps/server/test/helpers/instalacionPersonal.ts`) es la base para unificar los esquemas de prueba |
| **WhatsApp** (0010, rama aparte) | `convocatorias`, `mensajes_whatsapp_entrantes` y 7 columnas de `event_staff` con 6 restricciones e índices. El servicio de asignaciones hace `left join` con `convocatorias` para el horario de quien confirmó por WhatsApp (`servicio.ts:309` y `:434`) [C] | Hoy no tiene datos [U] y la integración está aplazada. Retirarla exige cambiar el servicio, la 0011 (que verifica sus columnas) y sus pruebas: es una decisión (D7), no una limpieza |
| **Seguridad** (PR #42, #44 y #46; en `main`) | RLS en `config` [E]. Cifrado en el servidor de `users.phone/documento`, `quote.cliente_telefono/cliente_documento`, `empleados.documento/telefono/salario/numero_cuenta/banco` y `pqrs.telefono`; las columnas ya son `text` en Supabase [U] y hoy no hay filas cifradas [U]. Quita los permisos de `anon` y `authenticated` (`20261201130000`), ya aplicada [U] | Esta historia no cambia tipos ni nombres de las columnas cifradas. No se debe ejecutar `npm run cifrar:datos` mientras se aplica una migración de esta historia, porque los dos reescriben filas de las mismas tablas. Con la `20261201130000` aplicada, N6 queda resuelto |
| **Sitio institucional** | Ninguna: no llama a la API ni a Supabase [C] | Solo documental: `docs/institucional/inventario-datos-personales.md` está desactualizado (15-oct; no menciona el cifrado y cita `packages/db/src/empleados.ts`, que ya no existe). Cualquier cambio de columnas personales obliga a actualizarlo, junto con la política de privacidad |

### 1.4 Medición de la base real (1 y 2 de diciembre) [U]

Resultados del Anexo A (1-dic), del Anexo A2 (2-dic) y de tres consultas complementarias. Todos son conteos, fechas o meses, sin datos personales.

| Bloque | Resultado |
|---|---|
| **A.** Filas en las 10 tablas candidatas | `vehicles`, `package`, `package_items`, `dispatch`, `dispatch_audit`, `dispatch_items`, `dispatch_stock_items` y `unavailability_inventory`: 0 cada una · `components`: **35** · `inventory_components`: **40** |
| **B.** `profiles` con `key` / `bank_account` / `"CC"` | 0 / 0 / 0 |
| **C.** Duplicados que impedirían las restricciones nuevas | `"PriceVariants"` por (variante, cantidad): 0 · tramos con precio < 0 o cantidad < 1: 0 · `unavailability_users` por (persona, día): 0 · nombres de rol repetidos: 0 |
| **D.** Cotizaciones | 16 en total · sin servicios guardados: **9** · total que no cuadra con los precios vigentes: **8** · eventos con `total_paid` distinto de la suma de sus pagos: 0 |
| **E.** Los 11 eventos frente a su cotización | `venue_id` distinto: 0 · solo en la cotización: 5 · nombre manual distinto: 0 · sede del catálogo y lugar manual a la vez: 0 · `transportation_id` distinto: 0 · solo en la cotización: 5 · fecha distinta: **2** · hora `00:00` de relleno: 4 · hora distinta (sin contar `00:00`): 0 · cliente, tipo, dirección y dirección manual distintos: 0 |
| **F.** Pagos y borrados | eventos con pagos: 3 · variantes del catálogo usadas en cotizaciones: 43 · eventos que hoy cumplen la condición de borrado de `event_quote_verification()`: 0 (0 con pagos) |
| **G.** Nómina | empleados activos: 21 · con celular repetido en otra ficha: 0 |
| **Tarea programada** | `cron.job`: 1 tarea, y es la que ejecuta `event_quote_verification()` |
| **Cifrado** | filas cifradas (`enc:v1:`) en `users`, `quote`, `empleados` y `pqrs`: 0 · `users.phone`, `quote.cliente_telefono` y `empleados.salario` ya son `text` |
| **Tarea de borrado** (A2, consulta 1) | `fecha_maxima_separacion_evento`: 365 días · eventos que borraría si nada cambia: **4** (1 con pagos, 1 con personal asignado) · primer borrado previsto: **21-oct-2027** |
| **Permisos públicos** (A2, consulta 2) | permisos de `anon` y `authenticated` sobre las tablas de `public`: 0 · políticas de inserción pública: 0. La `20261201130000` está aplicada |
| **Cotizaciones por mes** (A2, consulta 3) | oct-2026: 3 con servicios (las 3 cuadran) y 8 sin servicios (7 no cuadran: 4 con el total mayor y 3 con el total menor que el calculado) · nov-2026: 4 con servicios (las 4 cuadran) y 1 sin servicios (no cuadra; total mayor) |
| **Medido en la mañana** | `event_staff`: 20 filas, todas manuales · 0 convocatorias y 0 mensajes de WhatsApp · 16 perfiles (1 administradora, 1 secretaria, 1 jefe de logística y 13 de trabajador, todos los de trabajador sin correo) · 21 empleados, ninguno con `sin_contrato` |

**Qué significa:**
1. **La Fase 1 no necesita limpieza previa.** No hay duplicados, las tres columnas de `profiles` están vacías y solo `components` e `inventory_components` necesitan archivo antes de eliminarse.
2. **`components` es una redundancia, no información única** [C]. La carga `packages/db/supabase/catalogo_inventario.sql:219` y `:259`. Guarda, por tipo de elemento, lo que incluye cada servicio, pero sin cantidades, con el precio siempre en 0 y con 3 pares de nombres casi repetidos («Par led LP 006» y «Par led LP006», «Ingeniero de Iluminación» e «Ingeniero de Iluminacion», «Máquina de Humo» y «Maquina de humo»). La misma lista, por variante y con cantidades, está en `inventory_variants.detailed_description`, que usan 6 archivos del servidor, y en el `data-incluye` de `apps/web/src/catalogo.html`. Eliminarla no pierde información, pero hay que quitar sus `INSERT` del script del catálogo.
3. **H2 casi no tiene conflictos de datos.**
   - Las 2 fechas distintas son el único conflicto real. Todo el servidor lee `coalesce(e.date, q.date)`, así que las pantallas ya muestran la del evento, y copiarla a la cotización no cambia nada visible (D5).
   - Los 4 eventos con hora `00:00` se ven a medianoche en el calendario de «Nuevo evento» (`listarEventos`, `packages/db/src/eventos.ts:185`), mientras Consulta y Asignaciones ignoran esa hora.
   - Los 5 eventos sin sede ni transporte propios nunca recibieron la copia: no hay nada que reconciliar, pero están expuestos al caso H2 de la sección 1.5.
4. **H3 se concentra en las cotizaciones sin desglose.** Las 7 que tienen servicios guardados cuadran con los precios vigentes, así que su precio cotizado se puede llenar con exactitud. Las 8 que no cuadran están entre las 9 sin servicios guardados: 8 de octubre, probablemente de una versión anterior del cotizador [H], y 1 de noviembre. No hay señal de un flujo actual que cree cotizaciones vacías; la de noviembre conviene revisarla a mano. El riesgo real llega con el primer cambio de precios: desde ese momento, ninguna cotización con servicios podría recalcularse.
5. **H4 está activo, pero sin urgencia inmediata.** La tarea usa el mismo valor que limita la reserva (365 días): borra un evento un año después de su fecha si no se pagó completo. Ningún evento cumple la condición antes del 21-oct-2027, salvo que alguien registre o cambie un evento a una fecha pasada. De los 4 que la cumplirían, uno perdería sus pagos y otro su personal asignado.
6. **La base ya está lista para el cifrado,** aunque todavía no hay nada cifrado. Todos los entornos, incluido el despliegue, tienen que usar la misma clave (N9).

### 1.5 Los cuatro casos documentados, reproducidos [P]

Se reprodujeron el 1-dic, sobre `8af5634`, con el servidor real sobre PGlite y el arnés de pruebas (`apps/server/test/helpers/servidor.ts`). La integración del cifrado no tocó esas rutas de código salvo para cifrar el teléfono y el documento. Desde el 2-dic los cuatro casos son pruebas del repositorio (`apps/server/test/regresiones-base.test.ts`), sobre la base instalada con las migraciones reales, y dan exactamente los resultados de esta tabla.

| Caso | Esperado | Obtenido el 1-dic |
|---|---|---|
| **H2.** Evento con sede «Otro»; «Guardar datos» dos veces sin ciudad | Total de $4.650.000 a $4.200.000, una sola vez | $4.650.000 → $4.200.000 → **$3.750.000**. Después, cotizaciones muestra «Club Campestre» y el transporte 1; consulta muestra «Finca La Prueba» |
| **H3.** Subir el piso 5×5 de $3.800.000 a $4.000.000 y quitarlo | Total de $850.000 | **$650.000**, con respuesta 200 |
| **H3.** Subirlo a $9.000.000 y quitarlo | Edición guardada | **Error 500**: `quote_total_check` |
| **H10.** `UPDATE` de una línea con el trigger de `20260930140400_updated_at_triggers.sql` | Línea actualizada | `record "new" has no field "event_id"` |

**Por qué ocurre el caso H2** [C]:
1. `PUT /:id/datos` toma el transporte anterior de `coalesce(e.transportation_id, q.transportation_id)` (`cotizaciones.routes.ts:55`).
2. Escribe en `events` cuando el evento existe (`:550-573`) y resta el precio de ese transporte (`:575-583`).
3. En el segundo guardado, como el evento ya no tiene transporte, el `coalesce` resucita el de la cotización y lo vuelve a restar.

### 1.6 Pruebas y esquemas de prueba

- **Resultados vigentes** [C] (3-dic, con la Fase 3): servidor 519/519, sin pendientes (las regresiones de H3 y H10 ya pasan), y web 143/143. Las pruebas de la API corren sobre una base instalada desde cero, que ya incluye las Fases 1, 2 y 3. La simulación de Supabase incluye las tres fases, como está la base real desde el 3-dic.
- **Una sola base de pruebas** [C], desde el 2-dic. Todas las pruebas del servidor instalan la base con las migraciones reales (`helpers/instalacionProyecto.ts`): el arnés `helpers/servidor.ts`, consulta, asignaciones, horarios y el modelo de convocatorias. Las que prueban una migración concreta parten de la base como estaba antes de ella, con los cambios que ya se habían hecho desde el panel (`rutaProyectoAntesDe`). Se eliminaron los 4 esquemas escritos a mano (`esquema_cotizaciones.sql`, `esquema_asignacion.sql`, `esquema_base.sql` y `esquema_consulta.sql`, 597 líneas). Solo queda `fixtures/0010_version_anterior.sql`, que es la primera versión real de la 0010.
- **Lo que los esquemas escritos a mano ocultaban** [P]: claves foráneas a `profiles` y a `auth.users`, las reglas de la 0010 sobre convocatorias y envíos, que `quote_historial.id` es un UUID y que los roles del panel son datos. Las pruebas se ajustaron en su preparación, sin cambiar ninguna aserción.
- **Lógica de producción ahora probada** [C]: `update_initial_payment`, `max_date_validation`, `event_quote_verification`, `update_total_quote` y `set_updated_at_event_quote` corren en todas las pruebas, porque vienen de las migraciones reales. Por eso H10 ya se detecta (sección 1.5).

---

## 2. Comparación de hallazgos: 28-nov frente a hoy

| # | Hallazgo (28-nov) | Estado hoy | Evidencia actual |
|---|---|---|---|
| **H1** | El repositorio no reproduce la base real | **Corregido en lo esencial (D2)** | **Corregido el 2-dic:** todo el proyecto se instala desde cero con las migraciones reales de las dos carpetas, en el orden en que se crearon, y queda igual a Supabase en columnas, restricciones, índices, triggers, funciones, políticas y RLS, comparado con la exportación [P]. Lo cierra `20261202120000_reconciliar_esquema_con_supabase.sql`: crea `"PriceVariants"` y `quote.address`, deja opcionales `events.date/hour` y `profiles.nombre`, quita `inventory_variants.price` y quita el `ON DELETE SET NULL` de tres claves de `events`; en Supabase no cambia nada [P]. `esquema.sql`, que no compilaba, pasó a `packages/db/supabase/historico/`. La versión duplicada (N1) también está corregida. **Sigue:** `profiles.key/bank_account/"CC"` solo existen en Supabase (D8); la CLI no puede instalar desde cero (N11); la 0004 no puede aplicarse tras la 0001-0003, por eso la ruta empieza en la 0004 [P]. **Corregido también:** las pruebas ya no usan esquemas escritos a mano |
| **H2** | `events` repite 9 columnas de `quote` | **Corregido el 3-dic (Fase 2)** | **3-dic:** el servidor lee y escribe la logística solo en `quote`, con una sola regla para el lugar (`apps/server/src/lugarEvento.ts`); la regresión de H2 pasa [P]. La migración `20261203120000` se aplicó en Supabase: `events` ya no tiene las 9 columnas [U]. **Antes (1-dic):** las 9 columnas seguían [E]. 31 lecturas `coalesce(e.x, q.x)` en 5 archivos: `logistica.routes.ts` (13), `cotizaciones.routes.ts` (7), `servicio.ts` (4), `consultaClientes.ts` (4) y `contratos.routes.ts` (3) [C]. Cinco reglas para el lugar: `cotizaciones.routes.ts:52-71`, `consultaClientes.ts:123`, `logistica.routes.ts:36` y `:100`, `servicio.ts:241` y `eventos.ts:187` [C]. El evento nace con hora `00:00:00` (`cotizaciones.routes.ts:644`) [C]. Reproducido [P]. En la base: 2 fechas distintas, 4 horas de relleno y 5 eventos sin sede ni transporte propios; nada más difiere [U] |
| **H3** | El total no se puede recalcular | **Corregido en la Fase 3 (aplicada el 3-dic; falta publicar el código).** Antes: vigente y concentrado en las cotizaciones sin desglose | `quote_items` no guarda precio [E]; el trigger `update_total_quote` usa el precio vigente de `"PriceVariants"` [E]; el panel lee precios vigentes (`cotizaciones.routes.ts:170-185`) y el transporte se ajusta con el precio vigente (`:575-583`) [C]. Reproducido en dos variantes [P]. Las 7 cotizaciones con servicios cuadran con los precios vigentes; las 8 que no cuadran están entre las 9 sin servicios (8 de octubre y 1 de noviembre) [U] |
| **H4** | Cascadas sobre registros históricos | **Activo; se mantiene por decisión D4** | Siguen en `CASCADE` [E]: `transactions.event_id`, `quote_items.variant_id`, `events.quote_id`, `inventory_variants.inventory_id`, `"PriceVariants".id_variant`, `event_staff.event_id/profile_id` y `unavailability_users.id_user`. **La tarea `day_verification` está programada** [U]: borra los eventos cuya fecha pasó hace más de `fecha_maxima_separacion_evento` días y que no están confirmados o no están pagados del todo (`updated_at_triggers.sql:218-241`) [C]. Con 365 días configurados, 4 eventos la cumplirían con el tiempo (1 con pagos y 1 con personal); el primero, el 21-oct-2027 [U]. **Corregido:** `event_staff.convocatoria_id` pasó a `RESTRICT` (0013) [U] |
| **H5** | 10 tablas sin uso | **Corregido el 2-dic (Fase 1)** | Tenían 0 usos en el código de 59 ramas [C] y 43 de las 98 políticas RLS [E]. 8 estaban vacías; `components` (35) e `inventory_components` (40) eran una copia redundante y se archivaron en CSV antes de eliminarlas. Ya no existen en Supabase, tampoco la vista `events_dispatch` [U] |
| **H6** | Columnas huérfanas o duplicadas | **Cambió** | **Corregido en la base:** `inventory_variants.price_variants` ya no existe [E], y `AGENTS.md` ya no lo menciona (corregido el 2-dic) [C]. **Corregido el 2-dic (Fase 1):** `profiles.key`, `bank_account` y `"CC"`, vacías y sin uso, se retiraron [U]. **Sigue:** `profiles.correo` copia `auth.users.email`; `packages/db/src/eventos.ts:18` lee el nombre de los metadatos de Auth teniendo `profiles.nombre` [C] |
| **H7** | Nómina y cuentas unidas por teléfono | **Cambió: ya no bloquea el cifrado** | La unión sigue sin clave foránea, pero ahora se hace en el servidor: `celularDeNomina` y `fichasNomina` (`servicio.ts:271-292`) descifran el teléfono de cada ficha y lo comparan con `auth.users.phone`; lo usan `filasDelEvento` (`:296`) y `listarCandidatos` (`:349`) [C]. Lee toda la nómina en cada consulta. Ningún celular repetido entre empleados activos [U] |
| **H8** | Restricciones que el código da por hechas | **Corregido en lo esencial (Fase 1)** | **Corregido:** `config` tiene RLS y dos políticas [E]. Desde el 2-dic, `"PriceVariants"` tiene `UNIQUE (id_variant, quantity)` y `CHECK (price >= 0 and quantity >= 1)`, `unavailability_users` tiene `UNIQUE (id_user, date)` y `role` tiene `UNIQUE (name)` [U]. **Sigue:** `"PriceVariants"` con RLS activo y sin políticas (solo la lee el servidor) [E]; `max_date_validation` solo en `INSERT` [E] |
| **H9** | Ciudad en texto libre | **Vigente** | `apps/web/src/main.ts:160,186` y `apps/web/src/cotizaciones.ts:144,160` emparejan por igualdad de texto [C] |
| **H10** | Trigger que rompe un `UPDATE` | **Corregido en la Fase 3 (aplicada el 3-dic; falta publicar el código).** Antes: vigente e instalado en producción | El trigger `set_updated_at` en `quote_items` ejecuta `set_updated_at_event_quote()` [E]. Hoy el código no hace `UPDATE` de líneas [C], así que el fallo está latente. Reproducido [P]. **Se corrige en la Fase 3, no en la 1:** quitar solo este trigger dejaría el total mal, porque `update_total_quote`, en un `UPDATE`, suma la línea nueva completa sin restar la anterior. Pasar de 10 a 12 mesas de $40.000 dejaría $880.000 en vez de $480.000 [P]. Hoy, al fallar, el trigger roto impide esa corrupción |
| **H11** | Nombres inconsistentes | **Vigente** | Sin cambios (`id_variant` / `variant_id`, `creado_en` / `created_at`, `"PriceVariants"`, `profiles.role_id integer` frente a `role.id bigint`) [E] |
| **H12** | `event_staff` mezcla asignación y convocatoria | **Cambió** | Convocatoria en `RESTRICT` (0013) y políticas mínimas (0014) [U]; 0 convocatorias [U]. El filtro sigue en 3 sitios: `servicio.ts:327` (`cuentaComoAsignado`) y `:437`, y `eventos.ts:153` [C]. Aceptable mientras siga la decisión D7 |

### Hallazgos nuevos

| # | Hallazgo | Evidencia | Efecto | Gravedad |
|---|---|---|---|---|
| **N1** | Dos migraciones con la versión `20261130120000` | **Corregido el 2-dic (D9).** La de horarios pasó a `20261130110000_horarios_por_actividad_en_eventos.sql`, con su reversa y sus 11 referencias; las 484 pruebas del servidor pasan [C]. Es la misma migración, ya aplicada e idempotente, así que renombrarla no cambia la base. En `packages/db/supabase/migrations`, la carpeta que usa la CLI (`config.toml`), ya no hay versiones repetidas. En `supabase/migrations` se repite la `0010`, pero esa carpeta no la usa la CLI y la decisión de no renombrarla está documentada en `docs/base-de-datos/modulo-personal.md` | La CLI de Supabase no podía distinguirlas | Cerrado |
| **N2** | Lógica de producción sin pruebas | **Corregido el 2-dic.** Todas las pruebas usan la base instalada con las migraciones reales, con sus triggers de producción (ver 1.6) [C] | Un cambio en `events` o `transactions` que rompa un trigger lo detectan las pruebas | Cerrado |
| **N3** | Borrar una cuenta se comporta distinto según su historia | `event_staff` y `unavailability_users` en `CASCADE`, pero `quote_historial.profile_id`, `pqrs.respondido_por` y `events.contrato_*_por` en `NO ACTION` [E] | Borrar un trabajador borra sus asignaciones; borrar a quien escribió historial falla con error de clave foránea, y «Cuentas de acceso» muestra «No se pudo eliminar la cuenta. Inténtalo de nuevo.», aunque reintentar no sirve (`cuentasAcceso.routes.ts:218-221`) [C] | Media |
| **N4** | Datos personales repetidos | Teléfono y documento del cliente en `users` y en `quote.cliente_*`, leídos con `coalesce` (`cotizaciones.routes.ts:61-62`) y ahora cifrados en las dos tablas; dirección en `quote` y en `events`, sin cifrar [C][E] | Más copias que mantener. La Fase 2 quita la copia de la dirección | Baja |
| **N5** | Operaciones SQL sobre columnas personales | **Resuelto por diseño.** El equipo cifró documentos, teléfonos, cuentas y salarios, no nombres ni correos: la búsqueda por nombre (`consultaClientes.ts:398`), el orden por nombre y `on conflict (email)` (`cotizaciones.routes.ts:285`, `:535`) siguen funcionando, y ninguna consulta filtra por una columna cifrada [C] | — | Cerrado |
| **N6** | Permisos amplios por omisión | **Corregido y aplicado.** `20261201130000_sin_acceso_publico_a_tablas.sql` quita todos los permisos de `anon` y `authenticated`, también para las tablas futuras, y borra 3 políticas de inserción pública [C]. En la base quedan 0 permisos y 0 de esas políticas [U] | Ninguna tabla o columna nueva de esta historia hereda permisos públicos | Cerrado |
| **N7** | `events.total_paid` solo se mantiene al insertar | El trigger `update_initial_payment` es solo `AFTER INSERT` [E]; la app solo inserta pagos (`pagos.ts`) [C]; hoy cuadra en todos los eventos [U] | Latente: un pago borrado o editado por fuera de la app descuadra el total | Baja |
| **N8** | Documentación desactualizada | `AGENTS.md` corregido el 2-dic: el precio vive en `"PriceVariants"`. Sigue `inventario-datos-personales.md` (15-oct, sin el cifrado), que es del equipo de seguridad [C] | Orienta mal a quien cambie datos personales | Baja |
| **N9** | La base depende de una clave externa | Las columnas cifradas solo se leen con `CLAVE_CIFRADO_DATOS`; si se pierde, esos datos no se recuperan (`apps/server/.env.example`) [C]. Hoy 0 filas cifradas [U] | Cualquier archivo CSV, respaldo o copia de esas columnas tiene que hacerse por el servidor, con la clave; en SQL solo se ve el texto cifrado. Ninguna de las tablas que se eliminan tiene columnas cifradas | Media |
| **N10** | Supabase tenía una versión de la migración de horarios que nunca estuvo en un commit | Supabase tiene 2 restricciones por actividad (`events_*_par_chk` y `events_*_orden_chk`) [E]; el archivo creaba 1 equivalente (`events_*_horario_chk`) [C] | Una base nueva no era igual a la real. **Corregido el 2-dic:** el archivo crea ahora las mismas restricciones que Supabase; el código no usa esos nombres [C] | Cerrado |
| **N11** | Las tres migraciones de datos de octubre solo sirven en producción | `20261012120000`, `130000` y `140000` trabajan con identificadores del catálogo real y se detienen sin ellos [C][P] | La CLI no puede instalar desde cero (`supabase db reset`). La ruta desde cero de `instalacion.md` no las ejecuta y la reconciliación recoge sus cambios de estructura | Baja (documentado) |
| **N12** | El script del catálogo en SQL está desactualizado | `packages/db/supabase/catalogo_inventario.sql` inserta en `inventory_variants.price_variants`, que ya no existe, y llena `components` [C]. El catálogo vigente se carga con `npm run seed:catalogo`, que escribe en `"PriceVariants"` [C] | Quien lo use en una base nueva verá un error | Baja |

---

## 3. Inventario de tablas, dependencias y decisión

Columnas según la exportación [E]. La columna «Seguridad» indica qué historia del equipo toca la tabla (HS1, datos de trabajadores; HS2, datos de usuarios) y qué columnas se cifran.

| Tabla | Col. | Depende de | Dependen de ella | Seguridad | Decisión |
|---|---:|---|---|---|---|
| `users` | 5 | — | `quote`, `events` | **HS2**: `phone` y `documento` cifrados; `email` y `name` sin cifrar | Conservar |
| `quote` | 17 | `users`, `venue`, `transportation` | `events`, `quote_items`, `quote_extra_items`, `quote_historial` | **HS2**: `cliente_telefono` y `cliente_documento` cifrados; `address` y `venue_direccion_manual` sin cifrar | **Modificar**: única dueña de la logística; guarda el precio del transporte cobrado |
| `quote_items` | 4 | `quote`, `inventory_variants` | — | — | **Modificar**: precio unitario guardado; FK a la variante en `RESTRICT`; quitar el trigger roto |
| `quote_extra_items` | 11 | `quote` | — | Interna (costo de proveedor) | Conservar |
| `quote_historial` | 11 | `quote`, `profiles` | — | `profile_nombre` | Conservar (bitácora) |
| `events` | 28 | `quote`, `users`, `venue`, `transportation`, `profiles` | `transactions`, `event_staff`, `convocatorias` | **HS2**: `address`, `venue_direccion_manual` y `contrato_firmado_nombre` sin cifrar; el PDF del contrato se cifra en disco | **Modificar**: −9 columnas de logística; conserva confirmación, pagos, contrato, `hora_fin` y horarios por actividad |
| `transactions` | 7 | `events` | — | HS2 (`payment_reference`, `receipt_url`) | **Modificar**: FK en `RESTRICT` |
| `config` | 3 | — | Triggers | Ya tratada por seguridad | Conservar (fuera de esta historia) |
| `inventory` | 5 | — | `inventory_variants` | — | Conservar |
| `inventory_variants` | 7 | `inventory` | `quote_items`, `"PriceVariants"`, `stock` | — | **Modificar**: FK a `inventory` en `RESTRICT` (que borrar un tipo no arrastre historia) |
| `"PriceVariants"` | 5 | `inventory_variants` | — | — | **Modificar**: `UNIQUE (id_variant, quantity)` y `CHECK`. La creación en una migración ya está (D2) |
| `stock` | 7 | `inventory_variants` | — | — | Conservar |
| `venue` | 3 | — | `quote`, `events` | — | Conservar (ciudad por clave foránea, opcional, junto con HU3) |
| `transportation` | 3 | — | `quote`, `events` | — | Conservar |
| `profiles` | 5 | `auth.users`, `role` | Casi todo el personal | **HS1** (`nombre`, `correo`) | ✅ **Modificada** el 2-dic: se retiraron `key`, `bank_account` y `"CC"`, que estaban vacías (D8) |
| `role` | 3 | — | `profiles` | — | **Modificar**: `UNIQUE (name)` |
| `empleados` | 11 | — | Asignaciones (por teléfono) | **HS1**: `documento`, `telefono`, `salario` (ahora `text`), `numero_cuenta` y `banco` cifrados | Conservar; `profile_id` opcional (D10) |
| `event_staff` | 10 | `events`, `profiles`, `convocatorias` | — | HS1 (dónde trabaja cada persona) | Conservar (ya consolidada) |
| `unavailability_users` | 3 | `profiles` | — | HS1 | **Modificar**: `UNIQUE (id_user, date)` |
| `pqrs` | 9 | `profiles` | — | **HS2**: `telefono` cifrado; `nombre`, `correo` y `mensaje` sin cifrar | Conservar |
| `convocatorias` | 9 | `events` | `event_staff`, `mensajes_*` | HS1 | Conservar hasta D7 |
| `mensajes_whatsapp_entrantes` | 11 | `convocatorias`, `profiles` | — | **HS1** (`telefono_remitente`, `contenido`, `payload`) | Conservar hasta D7 |
| `components` | 6 | — | `inventory_components` | — | ✅ **Eliminada** el 2-dic (35 filas, archivadas en CSV; copia de `detailed_description`) |
| `inventory_components` | 2 | `inventory`, `components` | — | — | ✅ **Eliminada** el 2-dic (40 filas, archivadas en CSV) |
| `unavailability_inventory` | 3 | `inventory_variants` | — | — | ✅ **Eliminada** el 2-dic (vacía) |
| `vehicles` | 3 | — | `dispatch` | — | ✅ **Eliminada** el 2-dic (vacía) |
| `package` | 2 | — | `package_items`, `dispatch_items` | — | ✅ **Eliminada** el 2-dic (vacía) |
| `package_items` | 3 | `package`, `inventory_variants` | — | — | ✅ **Eliminada** el 2-dic (vacía) |
| `dispatch` | 7 | `events`, `profiles`, `vehicles` | `dispatch_audit`, `dispatch_items` | — | ✅ **Eliminada** el 2-dic (vacía) |
| `dispatch_audit` | 6 | `dispatch`, `profiles` | — | — | ✅ **Eliminada** el 2-dic (vacía) |
| `dispatch_items` | 3 | `dispatch`, `package` | `dispatch_stock_items` | — | ✅ **Eliminada** el 2-dic (vacía) |
| `dispatch_stock_items` | 3 | `dispatch_items`, `stock` | — | — | ✅ **Eliminada** el 2-dic (vacía) |
| vista `events_dispatch` | — | `events` | — | Expone eventos a cualquier perfil | ✅ **Eliminada** el 2-dic |

**Resultado:** se conservan 11 tablas, se modifican 11, se eliminan 10 más la vista, y no se fusiona ninguna. Quedan **22 tablas**; serían 20 si D7 decide retirar WhatsApp.

**Fusiones evaluadas y descartadas:**

| Fusión | Por qué se descarta |
|---|---|
| `events` → `quote` | `transactions`, `event_staff` y `convocatorias` apuntan a `events.id`; la API la usa (`/api/eventos/:id/personal`, `/horarios`, pagos); los horarios por actividad son propios del evento; la mayoría de cotizaciones no llega a evento (16 cotizaciones, 11 eventos [U]) |
| `quote_extra_items` → `quote_items` | Costo de proveedor interno y RLS distinta |
| `empleados` → `profiles` | No toda persona de la nómina tiene cuenta (21 empleados activos y 13 cuentas de trabajador [U]); `profiles.id` es el de Auth; mezclar nómina y cuentas complica el trabajo de HS1 |
| `quote.cliente_*` → `users` | `quote.cliente_*` guarda lo que dio la persona en esa cotización (`20261101120000`); no es redundancia, aunque son copias que ahora se guardan cifradas (N4) |
| `role` como enum | Las funciones RLS leen la tabla |

---

## 4. Diagrama entidad-relación actual

Las 22 tablas en uso. Las líneas punteadas son relaciones sin clave foránea. Las anotaciones `CASCADE` marcan los borrados en cascada que afectan a la historia.

```mermaid
erDiagram
    users ||--o{ quote : "client_id"
    users ||--o{ events : "client_id (repetido)"
    quote ||--o| events : "quote_id UNIQUE, CASCADE"
    quote ||--o{ quote_items : "CASCADE"
    quote ||--o{ quote_extra_items : "CASCADE"
    quote ||--o{ quote_historial : "CASCADE"
    venue ||--o{ quote : "venue_id"
    venue ||--o{ events : "venue_id (repetido)"
    transportation ||--o{ quote : "transportation_id"
    transportation ||--o{ events : "transportation_id (repetido)"
    inventory ||--o{ inventory_variants : "CASCADE"
    inventory_variants ||--o{ quote_items : "variant_id CASCADE"
    inventory_variants ||--o{ PriceVariants : "CASCADE"
    inventory_variants ||--o{ stock : "CASCADE"
    events ||--o{ transactions : "CASCADE"
    events ||--o{ event_staff : "CASCADE"
    events ||--o{ convocatorias : "event_id"
    convocatorias ||--o{ event_staff : "RESTRICT (0013)"
    convocatorias ||--o{ mensajes_whatsapp_entrantes : "SET NULL"
    auth_users ||--|| profiles : "id CASCADE"
    role ||--o{ profiles : "role_id"
    profiles ||--o{ event_staff : "CASCADE"
    profiles ||--o{ unavailability_users : "CASCADE"
    profiles ||--o{ quote_historial : "profile_id"
    profiles ||--o{ pqrs : "respondido_por"
    profiles ||--o{ mensajes_whatsapp_entrantes : "SET NULL"
    empleados }o..o| auth_users : "telefono = phone (sin FK, comparado descifrado en el servidor)"

    quote_items {
        bigint quote_id PK
        bigint variant_id PK "sin precio guardado"
        int quantity
    }
    events {
        bigint quote_id FK
        date date "repite quote"
        time hour "00:00 de relleno"
    }
    config {
        text key "leída por triggers"
    }
```

Las 10 tablas sin uso y sus relaciones:

```mermaid
erDiagram
    components ||--o{ inventory_components : "CASCADE"
    inventory ||--o{ inventory_components : "CASCADE"
    inventory_variants ||--o{ unavailability_inventory : "CASCADE"
    vehicles ||--o{ dispatch : "CASCADE"
    events ||--o{ dispatch : "CASCADE"
    profiles ||--o{ dispatch : "CASCADE"
    dispatch ||--o{ dispatch_audit : "CASCADE"
    profiles ||--o{ dispatch_audit : "CASCADE"
    dispatch ||--o{ dispatch_items : "CASCADE"
    package ||--o{ dispatch_items : "CASCADE"
    package ||--o{ package_items : "CASCADE"
    inventory_variants ||--o{ package_items : "CASCADE"
    dispatch_items ||--o{ dispatch_stock_items : "CASCADE"
    stock ||--o{ dispatch_stock_items : "CASCADE"
```

## 5. Diagrama entidad-relación propuesto

Son 22 tablas. Las relaciones se mantienen; cambian las reglas de borrado y las columnas indicadas. Las relaciones punteadas son opcionales (Fase 4).

```mermaid
erDiagram
    users ||--o{ quote : "client_id"
    quote ||--o| events : "quote_id UNIQUE"
    quote ||--o{ quote_items : "CASCADE (líneas sin valor propio)"
    quote ||--o{ quote_extra_items : "CASCADE"
    quote ||--o{ quote_historial : "CASCADE"
    venue ||--o{ quote : "venue_id"
    transportation ||--o{ quote : "transportation_id"
    inventory ||--o{ inventory_variants : "RESTRICT"
    inventory_variants ||--o{ quote_items : "RESTRICT"
    inventory_variants ||--o{ PriceVariants : "CASCADE, UNIQUE(id_variant, quantity)"
    inventory_variants ||--o{ stock : "CASCADE"
    events ||--o{ transactions : "RESTRICT"
    events ||--o{ event_staff : "CASCADE"
    events ||--o{ convocatorias : "event_id"
    convocatorias ||--o{ event_staff : "RESTRICT"
    convocatorias ||--o{ mensajes_whatsapp_entrantes : "SET NULL"
    auth_users ||--|| profiles : "id"
    role ||--o{ profiles : "role_id, UNIQUE(name)"
    profiles ||--o{ event_staff : "profile_id"
    profiles ||--o{ unavailability_users : "UNIQUE(id_user, date)"
    profiles ||--o{ quote_historial : "profile_id"
    profiles ||--o{ pqrs : "respondido_por"
    empleados |o..o| profiles : "profile_id (opcional, Fase 4)"
    transportation |o..o{ venue : "ciudad (opcional, Fase 4)"

    quote {
        bigint id PK
        bigint client_id FK
        date date "única fuente"
        time hour "única fuente"
        bigint venue_id FK "única fuente"
        bigint transportation_id FK "única fuente"
        numeric transporte_precio "NUEVO: precio cobrado"
        numeric ajuste_total "NUEVO: lo que las partes no explican"
        timestamptz precio_cambiado_en "NUEVO: cambio de precio sin revisar"
        numeric total "suma de lo guardado desde la Fase 3"
    }
    quote_items {
        bigint quote_id PK
        bigint variant_id PK
        int quantity
        numeric precio "NUEVO: lo que se cobra por la línea"
    }
    events {
        bigint id PK
        bigint quote_id FK
        boolean confirmed
        numeric total_paid
        time hora_fin "personal"
        timestamptz carga_inicio "horarios por actividad"
    }
```

---

## 6. Elementos que se conservan, modifican, fusionan o eliminan

| Elemento | Acción | Motivo | Fase |
|---|---|---|---|
| Tarea `day_verification` (`cron.job`) | **Se mantiene** (D4, 2-dic) | Borrará eventos con sus pagos y su personal a partir del 21-oct-2027 (H4) | — |
| Migración de horarios | ✅ **Cambió de versión** a `20261130110000` (D9) | Versión duplicada en `main` (N1) | 0 |
| `esquema.sql` (no compila) | ✅ **Archivado** en `packages/db/supabase/historico/` (D2) | Esquema obsoleto en la carpeta de migraciones (H1) | 0 |
| Diferencias entre una base nueva y Supabase | ✅ **Reconciliadas** con `20261202120000_reconciliar_esquema_con_supabase.sql` (D2) | Fuente única del esquema (H1, N10) | 0 |
| `AGENTS.md` | ✅ **Corregido** el 2-dic | Decía que el precio estaba en `price_variants` (N8) | 0 |
| Inventario de datos personales | **Avisar** al equipo de seguridad, que es su autor | No menciona el cifrado (N8) | 0 |
| 10 tablas y la vista `events_dispatch` | ✅ **Eliminadas** el 2-dic (Fase 1); antes se archivaron en CSV `components` e `inventory_components` (las otras 8 estaban vacías) | Sin uso en 59 ramas; 43 políticas sin función; cascadas peligrosas; `components` es una copia redundante | 1 |
| `catalogo_inventario.sql` | **Archivar** en `packages/db/supabase/historico/` (con aviso a su autor) | Desactualizado: inserta en una columna que ya no existe y en `components` (N12); el catálogo se carga con `npm run seed:catalogo` | 1 |
| Trigger `set_updated_at` en `quote_items` (función `set_updated_at_event_quote`) | **Corregir junto con `update_total_quote`** | Instalado en producción y roto (H10); quitarlo solo corrompería el total | 3 |
| `"PriceVariants"` | ✅ **Modificada** el 2-dic (Fase 1): `UNIQUE (id_variant, quantity)`; `CHECK (price >= 0 and quantity >= 1)`. La creación en una base nueva ya está (D2) | Tramos de precio ambiguos (H8); sin duplicados que limpiar | 1 |
| `unavailability_users` | ✅ **Modificada** el 2-dic (Fase 1): `UNIQUE (id_user, date)` | Hoy se evita con una consulta previa (H8); la ruta ya inserta con `on conflict do nothing` | 1 |
| `role` | ✅ **Modificada** el 2-dic (Fase 1): `UNIQUE (name)` | `asegurarCuenta()` toma la primera fila con `order by id limit 1` | 1 |
| `transactions.event_id` | **No se cambia** (D4) | Con `RESTRICT`, la tarea de borrado fallaría en cuanto le tocara un evento con pagos: sería modificar la tarea | — |
| `event_quote_verification()` | **Se mantiene** (D4) | Borra eventos con sus pagos y su personal | — |
| `profiles.key`, `bank_account`, `"CC"` | ✅ **Eliminadas** el 2-dic (Fase 1; estaban vacías: sin archivo) | Sin uso y sensibles (H6, D8) | 1 |
| Mensaje de «Cuentas de acceso» al borrar una cuenta con historial | ✅ **Corregido** el 2-dic: responde 409 y explica por qué, sin llamar a Supabase | Decía «Inténtalo de nuevo» aunque reintentar no servía (N3, D11) | — |
| 9 columnas de logística de `events` | **Eliminar** de `events` (expandir y contraer) | 3FN; 5 reglas de lugar; casos reproducidos (H2) | 2 |
| `quote_items.precio`, `quote.transporte_precio`, `quote.ajuste_total`, `quote.precio_cambiado_en` | **Agregar**, sin cambiar ningún total (lo que no cuadra queda en el ajuste) | Total recalculable desde ahora (H3) | 3 |
| `quote_items.variant_id`, `inventory_variants.inventory_id` | **Modificar**: `RESTRICT` | Borrar del catálogo no debe vaciar cotizaciones antiguas (H4) | 3 |
| `empleados.profile_id` | **Agregar** (opcional) | Evita leer y descifrar toda la nómina para unirla con las cuentas (H7) | 4 (con D10) |
| `venue.city` → `transportation` | **Modificar** (opcional) | Ciudad en texto libre (H9) | 4 (con HU3) |
| `convocatorias`, `mensajes_*`, 7 columnas de `event_staff` | **Conservar** o retirar según D7 | WhatsApp aplazado; 0 filas | 4 |
| `config` | **Conservar** | Ya la trató seguridad | — |
| Fusiones | **Ninguna** | Ver sección 3 | — |

## 7. Matriz de impacto, esfuerzo y riesgo

Escala: alto, medio o bajo. El riesgo es el de romper datos o funcionalidades al implementarlo.

| Mejora | Impacto | Esfuerzo | Riesgo | Prioridad |
|---|---|---|---|---|
| Cambiar la versión duplicada `20261130120000` (N1) | Alto | Bajo | Bajo | ✅ **Hecho el 2-dic** |
| Fuente única del esquema (H1, D2) | Alto | Medio | Bajo | ✅ **Hecho el 2-dic** |
| Esquema de pruebas unificado (N2) | Alto | Medio | Bajo | ✅ **Hecho el 2-dic** |
| Quitar el trigger roto de `quote_items` (H10) | Medio | Bajo | Medio (solo, corrompe el total) | **3 · Fase 3**, junto con `update_total_quote` |
| `UNIQUE`/`CHECK` en `"PriceVariants"`, `unavailability_users` y `role` (H8) | Medio | Bajo | Bajo (sin duplicados) | ✅ **Hecho el 2-dic** (Fase 1) |
| Eliminar las 10 tablas y la vista (H5) | Medio | Bajo | Bajo (8 vacías, 2 con archivo previo) | ✅ **Hecho el 2-dic** (Fase 1) |
| `transactions` en `RESTRICT` y regla de `day_verification` (H4) | Alto | Bajo | Medio (cambia una regla de negocio) | **Descartado** por D4: la tarea se mantiene |
| Retirar `profiles.key/bank_account/"CC"` (H6) | Medio (y reduce exposición) | Bajo | Bajo (vacías) | ✅ **Hecho el 2-dic** (Fase 1) |
| Logística solo en `quote` (H2) | **Alto** | Medio (5 módulos, 31 lecturas; los datos casi no difieren) | Bajo-medio | **2** |
| Precio guardado por línea (H3) | **Alto** | Medio | Bajo-medio (las 7 con servicios se llenan con exactitud; las 9 sin desglose quedan como están) | **3** (antes del primer cambio de precios) |
| `empleados.profile_id` (H7) | Bajo-medio | Medio | Bajo | 4 |
| Ciudad por clave foránea (H9) | Bajo | Medio | Bajo | 5 (con HU3) |
| Retirar WhatsApp (D7) | Bajo | Medio | Bajo | Según D7 |
| Renombrar tablas existentes (H11) | Bajo | Alto | Alto | **Descartado** |

---

## 8. Plan de implementación por fases

**Reglas comunes a todas las fases:**
- Cada fase es una migración propia, idempotente, dentro de un bloque transaccional, con comprobaciones previas que detienen la migración sin cambios ante un esquema desconocido (el patrón de la 0013). Lleva su reversa en `packages/db/supabase/respaldos/*.revertir.sql`.
- Se prueba en PGlite antes de aplicarse: ida, vuelta y doble ejecución.
- Se aplica a mano en el SQL Editor, con tu autorización, después de avisar al equipo.
- Ninguna fase se ejecuta en la base real sin tu aprobación, y yo no me conecto a ella: tú ejecutas las consultas que preparo y me pasas los conteos.
- No se ejecuta `npm run cifrar:datos` mientras se aplica una migración de esta historia.
- Las fases que cambian código (2 y 3) necesitan que el despliegue de `main` funcione.
- Los archivos CSV quedan fuera del repositorio, que es público.
- Cada fase termina con todas las pruebas en verde y con un recorrido manual: cotizar, editar, finalizar, contrato, pago, asignar personal y lista de carga.

### La tarea de borrado (H4): se mantiene (D4)

Decisión del 2-dic: la tarea `day_verification` se mantiene sin cambios. Con la configuración actual, el primer borrado sería el 21-oct-2027 (Anexo A2, consulta 1). Si más adelante se quiere pausar, estos son los comandos.

En el SQL Editor de Supabase:

```sql
select cron.unschedule('day_verification');
```

Para reactivarla tal como estaba:

```sql
select cron.schedule('day_verification', '1 0 * * *', $$ SELECT public.event_quote_verification(); $$);
```

Pausarla no toca ninguna tabla y se revierte con una línea. Requiere autorización y avisar al equipo, porque la tarea la creó otro integrante.

### Fase 0 · Preparar, sin cambiar la base real (✅ terminada el 2-dic)

1. ✅ **Resolver N1 (D9), hecho el 2-dic.** La migración de horarios pasó a `20261130110000`, con su reversa y todas sus referencias (`CLAUDE.md:33`, `apps/server/src/asignaciones/servicio.ts:15` y `:201`, `asignaciones/rutas.ts:60`, `test/asignaciones.test.ts:45`, `test/horarios-actividades.test.ts:6` y `:31`, `test/helpers/instalacionPersonal.ts:71` y `docs/base-de-datos/modulo-personal.md`). La migración y la guía del módulo explican el cambio, para que nadie la vuelva a ejecutar por error.
2. **Medición en solo lectura.** ✅ Anexo A (1-dic) y Anexo A2 (2-dic) recibidos (sección 1.4).
3. ✅ **Fuente única del esquema (D2), hecho el 2-dic,** por reconciliación incremental:
   - Se instaló todo el proyecto desde cero en PGlite con las migraciones reales de las dos carpetas, en el orden en que se crearon, y se comparó con la exportación de Supabase objeto por objeto. Triggers, funciones y políticas ya coincidían. Las tres migraciones de datos de octubre no pueden correr en una base nueva (N11).
   - `20261202120000_reconciliar_esquema_con_supabase.sql` cierra las diferencias: crea `"PriceVariants"` y `quote.address`, deja opcionales `events.date/hour` y `profiles.nombre`, quita `inventory_variants.price` y el `ON DELETE SET NULL` de tres claves de `events`. Cada paso comprueba antes si hace falta, así que en Supabase no cambia nada. Su reversa se niega a correr en una base con precios.
   - La migración de horarios crea ahora las mismas restricciones que Supabase (N10).
   - `esquema.sql` pasó a `packages/db/supabase/historico/`.
   - `docs/base-de-datos/instalacion.md` documenta el orden completo, qué no se ejecuta en una base nueva, el estado de Supabase y cómo añadir una migración.
   - `apps/server/test/instalacion-proyecto.test.ts` (7 pruebas) comprueba que una base nueva queda igual a Supabase, que la reconciliación no cambia nada en Supabase y se puede repetir, y que su reversa solo corre en una base nueva.
4. ✅ **Esquema de pruebas único, hecho el 2-dic.** Todas las pruebas del servidor usan la ruta de `helpers/instalacionProyecto.ts`, sin cambiar ninguna aserción, y se eliminaron los 4 esquemas escritos a mano (sección 1.6, N2).
5. ✅ **Pruebas de regresión de los 4 casos, hecho el 2-dic** (`apps/server/test/regresiones-base.test.ts`). Fallaban como en la sección 1.5, así que quedaron pendientes (`todo`) de su fase: H2 de la Fase 2, y las dos de H3 y la de H10 de la Fase 3 (la de H10 exige también que el total quede bien). Al cerrar cada fase hay que quitarle la marca `todo` a su prueba. La de H2 ya no la tiene (3-dic), y las de H3 y H10 tampoco, desde la Fase 3 (3-dic).
6. ✅ **Documentación, hecho el 2-dic:** `AGENTS.md` ya dice que el precio vive en `"PriceVariants"`. Falta avisar al equipo de seguridad de que el inventario de datos personales no menciona el cifrado; ese documento es suyo.

**Criterio de salida:** ✅ cumplido. Una instalación desde cero de todo el proyecto, sobre la que corren todas las pruebas, y las mediciones.

### Fase 1 · Limpieza sin cambio de comportamiento (✅ aplicada en Supabase el 2-dic)

Aplicada el 2-dic, después de exportar a CSV `components` e `inventory_components`. La primera ejecución se detuvo sin cambiar nada porque faltaba confirmar ese archivo; la segunda pasó. Las tres verificaciones dieron lo esperado: 0 de las 10 tablas y la vista, las 4 restricciones nuevas y 0 de las columnas retiradas de `profiles` [U].

`packages/db/supabase/migrations/20261202130000_limpieza_fase1.sql`, en un solo bloque:
1. Elimina las 10 tablas y la vista `events_dispatch` (D3); sus 43 políticas y sus triggers caen con ellas.
2. Crea los `UNIQUE` y `CHECK` de `"PriceVariants"`, `unavailability_users` y `role`. No hay duplicados que limpiar antes.
3. Retira `profiles.key/bank_account/"CC"` (D8). Están vacías, así que no necesitan archivo.

Antes de cambiar nada comprueba que las 8 tablas sin datos sigan vacías, que las tres columnas sigan vacías, que no haya duplicados y que, si `components` o `inventory_components` tienen filas, se haya confirmado su archivo en CSV. Si algo falla, se detiene sin cambiar nada.

**No incluye:** la regla de `day_verification` ni `transactions` en `RESTRICT` (D4: se mantienen), ni el trigger roto de `quote_items`, que pasa a la Fase 3 (ver H10).

**Cómo aplicarla:** exportar a CSV `components` e `inventory_components` desde el panel; quitar los guiones de la línea `set_config` del inicio del archivo; pegarlo completo en el SQL Editor; ejecutar las consultas de verificación del final. Con autorización y avisando al equipo.

**Pruebas:** `instalacion-proyecto.test.ts` comprueba que, aplicada a una base como la de Supabase, la deja igual a una base nueva; que se detiene sin cambiar nada en cada caso de riesgo; que se puede repetir; y que la reversa deja la base exactamente como estaba. Todas las pruebas del servidor corren sobre una base que ya la incluye.

**Reversa:** `respaldos/20261202130000_limpieza_fase1.revertir.sql`, con las sentencias originales copiadas de las migraciones; los datos de `components` e `inventory_components`, desde los CSV.

**Código (D11):** «Cuentas de acceso» explica con un 409 por qué no se puede borrar a quien aparece en el historial, las PQRS o los contratos, sin llamar a Supabase. El registro de un día no disponible usa `on conflict do nothing`, que funciona antes y después de la Fase 1.

### Fase 2 · La logística del evento vive solo en `quote` (H2) (aplicada el 3-dic)

Aplicada el 3-dic en Supabase. Antes:
- La vista previa dio 11 eventos, 5 con datos propios, 2 fechas distintas y 4 horas de relleno; ningún otro dato difería y ningún evento quedaba sin fecha [U].
- Se exportaron `events` y `quote` a CSV, fuera del repositorio, y se guardó el texto de las dos funciones que se reescriben, idéntico al de la reversa [U].
- Se comprobó que nada más en la base usaba las 9 columnas: solo sus 3 claves foráneas, las 2 funciones que se reescriben y los 3 triggers de `events`, lo mismo que en la simulación [U].

Las cuatro verificaciones dieron lo esperado: `events` sin las 9 columnas, las dos funciones leen `quote.date`, la tarea `day_verification` sigue igual (`1 0 * * *`) y ningún evento quedó sin fecha [U].

Se aplicó antes de publicar el código, por decisión del 3-dic: no hay acceso a Firebase y el PR se abre cuando la base, la migración y la plataforma funcionen. Hasta que el código de esta rama llegue a `main` y se despliegue, la versión en línea y las ramas que lean esas columnas de `events` fallan con la base compartida.

**Decisiones del 3-dic:** la tarea `day_verification` y la regla de fecha máxima pasan a leer la fecha de la cotización, con la misma regla (es lo que pide D4: que se comporten igual); y la copia de los datos y la eliminación de las columnas van juntas, en una sola migración, en vez de en dos despliegues.

**Migración** `20261203120000_logistica_solo_en_quote.sql`, en un solo bloque:
1. **Copiar** a `quote` lo que el evento tenía distinto; si los dos tienen valor, gana el del evento (D5). No se copia la hora `00:00` que escribía «finalizar» cuando nadie había dado la hora. El lugar pasa como bloque (sede, lugar escrito a mano y su dirección).
2. **Reescribir** `max_date_validation` y `event_quote_verification()` para que lean `quote.date`, con los mismos días (`fecha_maxima_separacion_evento`) y las mismas condiciones. La tarea programada no cambia.
3. **Eliminar** de `events` las 9 columnas (`client_id`, `event_type`, `venue_id`, `transportation_id`, `date`, `hour`, `address`, `venue_nombre_manual`, `venue_direccion_manual`), sin `CASCADE`.

Antes de cambiar nada comprueba que `quote` tenga las 9 columnas y, si `events` tiene datos en ellas, exige confirmar el archivo en CSV de `events` y `quote` (línea `set_config` del inicio, como la Fase 1). Se puede repetir. La vista previa `packages/db/supabase/consultas/20261203120000_logistica_solo_en_quote.vista_previa.sql` (solo lectura) cuenta qué copiaría, con las mismas condiciones.

**Código:** `cotizaciones.routes.ts` (consulta base, `PUT /:id/datos` siempre en `quote`, `POST /:id/finalizar` crea el evento sin copiar nada y sin la hora `00:00`), `consultaClientes.ts`, `logistica.routes.ts`, `contratos.routes.ts`, `asignaciones/servicio.ts` y `packages/db/src/eventos.ts`. Una sola regla para el lugar y la dirección (`apps/server/src/lugarEvento.ts`) sustituye las 5 anteriores; `eventos.ts`, que lee por la API de Supabase, aplica la misma regla. `events` conserva `hora_fin`, los horarios por actividad, la confirmación, los pagos y el contrato.

**Cambios visibles, todos para que las pantallas coincidan:**
- El PDF de la cotización y el contrato muestran el lugar escrito a mano; antes ponían «N/A» o «Por definir».
- La lista de carga de logística muestra la dirección del evento cuando hay sede registrada.
- El calendario de eventos ya no muestra la hora `00:00` de relleno: un evento sin hora en su cotización aparece sin hora.
- En los 2 eventos con fecha distinta, la cotización tomó la del evento al aplicar la migración.

**Pruebas:** `instalacion-proyecto.test.ts` comprueba, sobre una base como la de Supabase con eventos como los medidos, que copia lo que difiere y deja igual lo demás, que la vista previa cuenta exactamente lo que se copia, que se detiene sin cambiar nada sin la confirmación del CSV o si `events` tiene solo algunas columnas, que se puede repetir, que la reversa deja el esquema exactamente como estaba, que la tarea diaria borra los mismos eventos antes y después (D4) y que la regla de fecha máxima rechaza igual. La regresión de H2 ya no está pendiente.

**Cómo aplicarla (con autorización y avisando al equipo):**
1. Publicar el código de esta fase. Funciona con la base actual, que ya tiene opcionales `events.date` y `events.hour`; mientras tanto, la regla de fecha máxima de la base no revisa los eventos que crea «finalizar» (el formulario de nuevo evento la revisa en el código).
2. Ejecutar la vista previa y revisar sus cifras.
3. Exportar `events` y `quote` a CSV y guardar el texto actual de las dos funciones (consulta en el paso 2 del archivo), quitar los guiones de la línea `set_config`, ejecutar la migración y las verificaciones del final.

El orden importa: la versión publicada antes de esta fase lee las columnas de `events` y deja de funcionar en cuanto se eliminan. Las ramas de los compañeros que las usen también deben actualizarse. **Efecto en seguridad:** desaparecen las copias de `address` y `venue_direccion_manual` en `events`, que no están cifradas.

**Reversa:** `respaldos/20261203120000_logistica_solo_en_quote.revertir.sql` recrea las columnas como estaban, las llena desde `quote` y devuelve las dos funciones a su texto original; lo que la copia reemplazó en `quote`, desde el CSV de `quote`, y las horas de relleno, desde el de `events`. Solo sirve junto con el código anterior a esta fase.

### Fase 3 · Cada cotización guarda lo que cobra (H3, H10) (aplicada el 3-dic)

Aplicada el 3-dic en Supabase. Antes:
- La vista previa dio 18 cotizaciones [U]:
  - Las 8 con servicios cuadran exactamente con los precios vigentes. Sus 87 líneas tienen precio en el catálogo.
  - Las 8 que no cuadran son todas sin servicios guardados (7 del 10-oct y 1 del 7-nov). La suma de sus ajustes es $6.152.777.
  - 3 de ellas tienen ajuste negativo: las 14, 18 y 21, recibidas del 10-oct, cuyo total es menor que el precio de su transporte (−$105.000, −$150.000 y −$700.000).
  - 7 están en firme.
- Se guardó el texto de las dos funciones que se reescriben, idéntico al de la reversa [U].

Las cinco verificaciones dieron lo esperado: las 4 columnas nuevas, ninguna cotización descuadrada, 8 con ajuste (las mismas de la vista previa), los 4 triggers y las 2 claves en `RESTRICT` [U].

Se aplicó antes de publicar el código, como la Fase 2. Hasta que el código de esta rama llegue a `main` y se despliegue, el código anterior cuenta dos veces un cambio de transporte y «Nuevo evento» deja el total descuadrado. Por eso la Fase 2 ya no puede publicarse sola: la rama `feature/bd-fase3-precios` lleva las dos.

La medición mostró que los precios no han cambiado desde que se crearon las cotizaciones con servicios: las 7 cuadran exactamente con los precios vigentes. El problema está en las 9 que no tienen servicios guardados, cuyo total es el único dato. Esta fase debe aplicarse antes del primer cambio de precios del catálogo.

**Decisiones del 3-dic** (reemplazan la recomendación inicial de D6, «respetar lo cotizado»):
- Si cambia un precio del catálogo o de un transporte, cambia en todas las cotizaciones **salvo las que están en firme**: contrato enviado, evento definitivo, algún pago registrado o canceladas. Esas conservan el precio con el que se cotizaron.
- El cambio queda en el historial de la cotización, con el precio anterior y el nuevo de cada línea y el total antes y después. Además, un aviso en el detalle y una marca en la lista se quedan hasta que la administradora pulsa «Entendido». No sale en el PDF al cliente.
- El transporte sigue la misma regla.
- Si el total de una cotización no cuadra con sus partes, como en las de octubre sin servicios guardados, al editar sus servicios la pantalla muestra el total guardado y el recalculado, y la administradora elige.
- Se corrige que «Nuevo evento» guardara el total sin el transporte. Los eventos ya creados conservan su total.

**Migración** `20261203160000_precio_guardado_por_linea.sql`, en un solo bloque:
1. **Columnas nuevas** (autorizadas el 3-dic): `quote_items.precio` (lo que se cobra por la línea), `quote.transporte_precio`, `quote.ajuste_total` (la parte del total que sus partes no explican; 0 si cuadra) y `quote.precio_cambiado_en` (desde cuándo hay un cambio de precio sin revisar).
2. **Llenarlas sin cambiar ningún total.** Cada línea toma el precio vigente: el tramo exacto de esa cantidad o, si no hay, el precio por unidad por la cantidad. El transporte toma el suyo, y la diferencia con el total guardado queda en `ajuste_total`. Desde ahí, siempre: total = líneas + transporte + elementos adicionales + ajuste.
3. **Triggers:**
   - Cada línea nueva toma el precio del catálogo (`precio_linea`).
   - `update_total_quote` suma y resta lo guardado, también al cambiar una línea.
   - `set_updated_at_event_quote` ya no toca `events` (H10).
   - Cambiar el transporte o el ajuste mueve el total (`cuadrar_total`), y un ajuste negativo nunca deja el total por debajo de 0.
   - Un cambio en `"PriceVariants"` o en el precio de `transportation` actualiza las cotizaciones que no están en firme y lo anota en su historial.
4. **Reglas de borrado:** `quote_items.variant_id` e `inventory_variants.inventory_id` pasan a `RESTRICT`, así que ya no se puede borrar del catálogo un servicio que está en una cotización.
5. El historial admite el tipo `cambio_precio`. Las funciones nuevas no se pueden llamar desde la API de Supabase.

Antes de cambiar nada comprueba que existan las tablas y que la base no tenga solo algunas de las columnas nuevas. Se puede repetir. La vista previa `packages/db/supabase/consultas/20261203160000_precio_guardado_por_linea.vista_previa.sql` (solo lectura) cuenta cuántas cotizaciones cuadran, cuántas quedan con ajuste y cuántas de ellas con ajuste negativo, cuántas están en firme y cuántas líneas no tienen precio en el catálogo. Trae además una consulta de detalle, cotización por cotización.

**Código:**
- `cotizaciones.routes.ts`:
  - Lee el precio guardado de cada línea y del transporte.
  - `PUT /:id/items`: en una cotización en firme, lo que sigue igual conserva su precio. Si el total no cuadra, exige elegir cuál queda (`total: 'guardado' | 'recalculado'`).
  - `PUT /:id/datos` ya no ajusta el transporte a mano: lo hace la base.
  - Nuevo `POST /:id/precio-revisado`.
- `consultaClientes.ts` muestra el transporte cobrado.
- `crearEvento` (`packages/db/src/eventos.ts`) guarda el total con el transporte y ya no lee precios.
- En la web:
  - `shared/cambioPrecio.ts`: la marca, el aviso con «Entendido» y la pregunta del total.
  - `shared/historialCotizacion.ts`: un solo historial para Cotizaciones y Eventos en proceso.

**Pruebas:**
- `instalacion-proyecto.test.ts` usa una base como la de Supabase con cotizaciones de cada caso. Comprueba que:
  - Ningún total cambia al aplicar la migración, y la vista previa cuenta exactamente lo que deja.
  - Un cambio de precio del catálogo o del transporte solo actualiza las cotizaciones que no están en firme, y queda anotado.
  - El total es siempre la suma de sus partes, y un ajuste negativo no impide cambiar un precio.
  - Ya no se puede borrar un servicio usado.
  - La migración se detiene si la base tiene solo algunas columnas, y se puede repetir.
  - La reversa deja el esquema como estaba sin cambiar ningún total.
- `precios-cotizacion.test.ts` prueba la API.
- Las regresiones de H3 y H10 ya no están pendientes.

**Cómo aplicarla (con autorización y avisando al equipo):**
1. Ejecutar la vista previa y revisar sus cifras. Con la consulta de detalle, revisar una por una las cotizaciones que quedan con ajuste, empezando por la de noviembre sin servicios, la única reciente.
2. Guardar el texto actual de `update_total_quote` y `set_updated_at_event_quote` (consulta en el paso 2 del archivo).
3. Ejecutar la migración y las verificaciones del final, **justo antes de publicar el código de esta fase**. El código de esta fase necesita las columnas nuevas. Con el código anterior, un cambio de transporte se contaría dos veces y «Nuevo evento» dejaría el total descuadrado. El código de esta rama incluye el de la Fase 2, que también falta publicar.
4. ✅ Agregar la Fase 3 a la simulación de Supabase de las pruebas (`rutaProyectoSupabaseActual()`), hecho el 3-dic.

**Reversa:** `respaldos/20261203160000_precio_guardado_por_linea.revertir.sql`:
- Quita los triggers, las funciones y las columnas nuevas.
- Devuelve `update_total_quote` y `set_updated_at_event_quote` a su texto anterior, y las reglas de borrado a `CASCADE`.
- Convierte las entradas `cambio_precio` del historial en comentarios.

Los totales quedan como estén en ese momento. Solo sirve junto con el código anterior a esta fase.

### Fase 4 · Opcionales, cada una con su aprobación

- `empleados.profile_id` con clave foránea (D10). Ya no lo exige el cifrado, pero evita leer y descifrar toda la nómina en cada consulta de asignaciones. Se llena con la unión por teléfono actual y la revisa la administradora.
- Ciudad por clave foránea, junto con HU3.
- Retirar WhatsApp (D7).
- Convención de nombres para objetos nuevos, sin renombrar los existentes.

---

## 9. Dependencias con las historias de seguridad del equipo

La mayor parte del trabajo de seguridad ya está en `main`. Esta tabla resume en qué punto está cada tema y qué hace esta historia (HU-BD) para no interferir.

| Tema | Estado | Qué hace HU-BD |
|---|---|---|
| RLS en `config` | Hecho y aplicado [E] | `config` queda fuera de esta historia |
| Cifrado de columnas | Código en `main`; columnas `text` aplicadas en Supabase [U]; 0 filas cifradas [U]. Falta que el equipo cifre los datos existentes (`npm run cifrar:datos`) y configure la misma clave en cada entorno, incluido el despliegue | No cambia tipos ni nombres de las columnas cifradas. No se aplica ninguna fase mientras corre `cifrar:datos`. Ninguna tabla que se elimina tiene columnas cifradas (N9) |
| Permisos de `anon` y `authenticated` | Hecho y aplicado [U] | Las tablas y columnas nuevas de esta historia no heredan permisos públicos (N6) |
| Unión nómina-cuenta (H7) | Resuelta en el servidor, descifrando | `empleados.profile_id` pasa a ser opcional (Fase 4) |
| Búsqueda y orden sobre datos cifrados (N5) | No aplica: nombres y correos no se cifran | Nada |
| Copias de datos personales (N4) | Teléfono y documento del cliente cifrados en `users` y en `quote` | La Fase 2 elimina la copia de la dirección en `events` |
| Migraciones | Versión duplicada `20261130120000` (N1), corregida el 2-dic | Acordar una convención: versión con fecha y hora únicas, comprobada antes de unir ramas |
| Documentación | `inventario-datos-personales.md` desactualizado | ✅ Actualizado el 3-dic, al aplicar la Fase 2 |

**Orden recomendado:**
1. ✅ Resolver N1 (hecho el 2-dic).
2. ✅ Fase 0: esquema y pruebas (hecho el 2-dic).
3. ✅ Fase 1: aplicada en Supabase el 2-dic.
4. ✅ Fase 2: aplicada en Supabase el 3-dic; falta fusionar y publicar el código.
5. ✅ Fase 3: aplicada en Supabase el 3-dic; falta publicar el código, junto con el de la Fase 2.
6. Fase 4, según las decisiones.

El cifrado de los datos existentes lo decide el equipo de seguridad y puede hacerse en cualquier momento, siempre que no coincida con la aplicación de una fase.

---

## 10. Decisiones que requieren tu aprobación

| # | Decisión | Recomendación |
|---|---|---|
| **D1** | Ejecutar las consultas de solo lectura de los anexos A y A2 | ✅ Hecho el 1 y el 2 de diciembre |
| **D2** | Fuente única del esquema: reconciliación incremental o volcado base con histórico | ✅ Aprobada y hecha el 2-dic: reconciliación incremental, sin tocar Supabase |
| **D3** | Eliminar `components` e `inventory_components` (35 y 40 filas), además de las 8 tablas vacías | ✅ Decidido y aplicado el 2-dic (Fase 1), con archivo CSV previo. La empresa tiene vehículos propios, pero las tablas de vehículos y despachos están vacías, ningún código las usa y no reflejan cómo trabaja: el manejo de vehículos se diseñará con información de la empresa (sección 11) |
| **D4** | Qué hacer con los eventos vencidos sin pagar | ✅ Decidido el 2-dic: la tarea se mantiene sin cambios. El 3-dic, para la Fase 2: pasa a leer la fecha de la cotización con la misma regla, porque `events.date` desaparece. Riesgo aceptado: desde el 21-oct-2027 borrará eventos vencidos sin pago completo, con sus pagos y su personal. Si se revisa más adelante: no tocar los confirmados con saldo (cuentas por cobrar) y marcar como cancelados los nunca confirmados, lo que exige un cambio de código (`estadoCotizacion.ts`) |
| **D5** | Cuando `quote` y `events` difieren, qué valor vale | ✅ Gana el del evento, que es el que mostraban las pantallas (Fase 2, 3-dic). La hora `00:00` de relleno no se copia |
| **D6** | Al editar una cotización: respetar los precios cotizados o actualizarlos al vigente | ✅ Decidido el 3-dic, en lugar de la recomendación inicial («respetar lo cotizado»). El precio sigue al catálogo en todas las cotizaciones salvo las que están en firme (contrato enviado, evento definitivo, algún pago o canceladas), y el transporte también. El cambio queda en el historial, con un aviso en el detalle y una marca en la lista hasta que la administradora lo da por visto, y no sale en el PDF. En las que no cuadran, se muestran el total guardado y el recalculado y elige la administradora (Fase 3) |
| **D7** | WhatsApp: mantener o retirar (`convocatorias`, `mensajes_*`, 7 columnas de `event_staff`) | Mantener mientras siga aplazado; decidir antes de la Fase 4 |
| **D8** | Retirar `profiles.key/bank_account/"CC"`, coordinado con HS1 | ✅ Aprobado y aplicado el 2-dic (Fase 1); también verificas la seguridad del personal |
| **D9** | Versión duplicada `20261130120000` | ✅ Aprobada y hecha el 2-dic: la migración de horarios pasó a `20261130110000`, sin tocar el trabajo de seguridad |
| **D10** | Agregar `empleados.profile_id` | Opcional; ya no es requisito del cifrado |
| **D11** | Borrar una cuenta borra sus asignaciones (`event_staff.profile_id CASCADE`, N3) | ✅ Decidido el 2-dic: se mantiene la cascada; el mensaje de «Cuentas de acceso» ya explica por qué no se puede borrar a quien tiene historial. Desactivar cuentas en vez de borrarlas queda como mejora a futuro (sección 11) |

## 11. Mejoras a futuro

Quedan fuera de esta historia. Se anotan para retomarlas cuando haya tiempo o información de la empresa.

| Mejora | Por qué | Origen |
|---|---|---|
| **Desactivar cuentas en vez de borrarlas**, como ya hace la nómina con «activo» | Así se conserva quién trabajó en cada evento: hoy borrar la cuenta de un trabajador borra también sus asignaciones, incluidas las de eventos pasados. La persona dejaría de poder entrar sin perder su historial | D11 |
| **Diseñar el manejo de vehículos y despachos** con información de la empresa | La empresa tiene vehículos propios. Las tablas eliminadas en la Fase 1 eran un esqueleto sin validar: el vehículo solo tenía placa y tipo, y los despachos se borraban en cascada con el vehículo, el evento o la cuenta. Su definición anterior queda en `20260925150600_esquema.sql` como referencia | D3 |
| **Revisar la tarea que borra eventos vencidos** antes del 21-oct-2027 | Ese día empezará a borrar eventos sin pago completo con sus pagos y su personal; contradice la sección 13 de la política de privacidad | D4 |
| **Registrar el consentimiento de WhatsApp**, fijar un plazo de conservación de los mensajes y permitir marcar «reclamo en trámite» | Lo exigen la política, la página de eliminación de datos y la futura verificación con Meta | `docs/institucional/inventario-datos-personales.md` |
| **Archivar `catalogo_inventario.sql`**, avisando a su autor | Está desactualizado; el catálogo se carga con `npm run seed:catalogo` | N12 |

---

## Anexo A · Consulta de solo lectura de la Fase 0

Ejecutada por el usuario el 1-dic; los resultados están en la sección 1.4. Es una única sentencia `SELECT` que devuelve 41 indicadores con su valor, sin nombres, correos, teléfonos, documentos ni identificadores. Se validó en PGlite sobre la simulación de «Supabase hoy».

```sql
with
precio as (
    select qi.quote_id, sum(coalesce(ex.price, base.price * qi.quantity, 0)) as servicios
      from public.quote_items qi
      left join public."PriceVariants" ex on ex.id_variant = qi.variant_id and ex.quantity = qi.quantity
      left join public."PriceVariants" base on base.id_variant = qi.variant_id and base.quantity = 1
     group by qi.quote_id
),
extras as (select quote_id, sum(quantity * unit_price) as extras from public.quote_extra_items group by quote_id),
calculado as (
    select q.id, q.total, coalesce(p.servicios, 0) + coalesce(x.extras, 0) + coalesce(t.price, 0) as esperado,
           p.quote_id is null as sin_servicios
      from public.quote q
      left join precio p on p.quote_id = q.id
      left join extras x on x.quote_id = q.id
      left join public.transportation t on t.id = q.transportation_id
),
par as (
    select e.*, q.client_id as q_client_id, q.event_type as q_event_type, q.venue_id as q_venue_id,
           q.transportation_id as q_transportation_id, q.date as q_date, q.hour as q_hour, q.address as q_address,
           q.venue_nombre_manual as q_venue_nombre_manual, q.venue_direccion_manual as q_venue_direccion_manual
      from public.events e join public.quote q on q.id = e.quote_id
)
select indicador, valor from (
    select 1 as o, 'A filas en vehicles' as indicador, (select count(*) from public.vehicles) as valor
    union all select 2, 'A filas en package', (select count(*) from public.package)
    union all select 3, 'A filas en package_items', (select count(*) from public.package_items)
    union all select 4, 'A filas en dispatch', (select count(*) from public.dispatch)
    union all select 5, 'A filas en dispatch_audit', (select count(*) from public.dispatch_audit)
    union all select 6, 'A filas en dispatch_items', (select count(*) from public.dispatch_items)
    union all select 7, 'A filas en dispatch_stock_items', (select count(*) from public.dispatch_stock_items)
    union all select 8, 'A filas en unavailability_inventory', (select count(*) from public.unavailability_inventory)
    union all select 9, 'A filas en components', (select count(*) from public.components)
    union all select 10, 'A filas en inventory_components', (select count(*) from public.inventory_components)
    union all select 11, 'B profiles con key', (select count(key) from public.profiles)
    union all select 12, 'B profiles con bank_account', (select count(bank_account) from public.profiles)
    union all select 13, 'B profiles con CC', (select count("CC") from public.profiles)
    union all select 14, 'C grupos duplicados en PriceVariants (variante, cantidad)', (select count(*) from (select 1 from public."PriceVariants" group by id_variant, quantity having count(*) > 1) d)
    union all select 15, 'C PriceVariants con precio < 0 o cantidad < 1', (select count(*) from public."PriceVariants" where price < 0 or quantity < 1)
    union all select 16, 'C grupos duplicados en unavailability_users (persona, día)', (select count(*) from (select 1 from public.unavailability_users group by id_user, date having count(*) > 1) d)
    union all select 17, 'C nombres de rol repetidos', (select count(*) from (select 1 from public.role group by name having count(*) > 1) d)
    union all select 18, 'D cotizaciones', (select count(*) from calculado)
    union all select 19, 'D cotizaciones sin servicios', (select count(*) from calculado where sin_servicios)
    union all select 20, 'D cotizaciones cuyo total no cuadra con los precios vigentes', (select count(*) from calculado where total <> esperado)
    union all select 21, 'D eventos con total_paid distinto de la suma de sus pagos', (select count(*) from public.events e where e.total_paid <> coalesce((select sum(amount) from public.transactions t where t.event_id = e.id), 0))
    union all select 22, 'E eventos', (select count(*) from par)
    union all select 23, 'E venue_id distinto', (select count(*) from par where venue_id is not null and q_venue_id is not null and venue_id <> q_venue_id)
    union all select 24, 'E venue_id solo en la cotización', (select count(*) from par where venue_id is null and q_venue_id is not null)
    union all select 25, 'E venue_nombre_manual distinto', (select count(*) from par where venue_nombre_manual is not null and q_venue_nombre_manual is not null and venue_nombre_manual <> q_venue_nombre_manual)
    union all select 26, 'E sede del catálogo y lugar manual a la vez (evento o cotización)', (select count(*) from par where coalesce(venue_id, q_venue_id) is not null and coalesce(venue_nombre_manual, q_venue_nombre_manual) is not null)
    union all select 27, 'E transportation_id distinto', (select count(*) from par where transportation_id is not null and q_transportation_id is not null and transportation_id <> q_transportation_id)
    union all select 28, 'E transportation_id solo en la cotización', (select count(*) from par where transportation_id is null and q_transportation_id is not null)
    union all select 29, 'E date distinta', (select count(*) from par where date is not null and q_date is not null and date <> q_date)
    union all select 30, 'E hora 00:00 de relleno en el evento', (select count(*) from par where hour = time '00:00')
    union all select 31, 'E hour distinta (sin contar 00:00)', (select count(*) from par where nullif(hour, time '00:00') is not null and q_hour is not null and hour <> q_hour)
    union all select 32, 'E client_id distinto', (select count(*) from par where client_id is not null and q_client_id is not null and client_id <> q_client_id)
    union all select 33, 'E event_type distinto', (select count(*) from par where event_type is not null and q_event_type is not null and event_type <> q_event_type)
    union all select 34, 'E address distinta', (select count(*) from par where address is not null and q_address is not null and address <> q_address)
    union all select 35, 'E venue_direccion_manual distinta', (select count(*) from par where venue_direccion_manual is not null and q_venue_direccion_manual is not null and venue_direccion_manual <> q_venue_direccion_manual)
    union all select 36, 'F eventos con pagos', (select count(distinct event_id) from public.transactions)
    union all select 37, 'F variantes del catálogo usadas en cotizaciones', (select count(distinct variant_id) from public.quote_items)
    union all select 38, 'F eventos que hoy cumplen la condición de borrado de event_quote_verification()', (select count(*) from public.events e where current_date - e.date > (select value::int from public.config where key = 'fecha_maxima_separacion_evento') and (e.confirmed = false or e.total_paid < (select sum(total) from public.quote where id = e.quote_id)))
    union all select 39, 'F de F38, con pagos registrados', (select count(*) from public.events e where current_date - e.date > (select value::int from public.config where key = 'fecha_maxima_separacion_evento') and (e.confirmed = false or e.total_paid < (select sum(total) from public.quote where id = e.quote_id)) and exists (select 1 from public.transactions t where t.event_id = e.id))
    union all select 40, 'G empleados activos', (select count(*) from public.empleados where activo)
    union all select 41, 'G empleados activos con celular repetido en otra ficha', (select count(*) from public.empleados e where activo and telefono is not null and exists (select 1 from public.empleados o where o.id <> e.id and regexp_replace(o.telefono, '[^0-9]', '', 'g') = regexp_replace(e.telefono, '[^0-9]', '', 'g')))
) x
order by o;
```

Consulta sobre la tarea programada, también ejecutada el 1-dic (respuesta: 1 tarea, que ejecuta `event_quote_verification()`):

```sql
select count(*) as tareas, count(*) filter (where command ilike '%event_quote_verification%') as borran_eventos from cron.job;
```

Nota: el indicador 41 compara los teléfonos de la nómina en texto. Funciona mientras no estén cifrados; después de `npm run cifrar:datos` solo puede medirse desde el servidor.

## Anexo A2 · Consultas complementarias, de solo lectura

Ejecutadas por el usuario el 2-dic; los resultados están en la sección 1.4. Las tres devuelven conteos, fechas o meses, sin datos personales. Se validaron en PGlite con datos de ejemplo; en PGlite no existe `cron`, por eso ninguna lo consulta.

**1. Cuándo borraría la tarea el primer evento si nada cambia.** `primer_borrado_previsto` es el primer día en que algún evento cumpliría la condición; si es una fecha pasada, ese evento ya la cumple.

```sql
select
    (select value from public.config where key = 'fecha_maxima_separacion_evento') as dias_config,
    count(*) as eventos_que_borraria_si_nada_cambia,
    count(*) filter (where exists (select 1 from public.transactions t where t.event_id = e.id)) as de_esos_con_pagos,
    count(*) filter (where exists (select 1 from public.event_staff s where s.event_id = e.id)) as de_esos_con_personal,
    min(e.date + c.dias + 1) as primer_borrado_previsto
from public.events e
cross join (select value::int as dias from public.config where key = 'fecha_maxima_separacion_evento') c
where e.date is not null
  and (e.confirmed = false or e.total_paid < (select q.total from public.quote q where q.id = e.quote_id));
```

**2. Si se aplicó la migración `20261201130000`.** Si los dos valores son 0, está aplicada.

```sql
select
    (select count(*)
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
      where n.nspname = 'public' and c.relkind in ('r', 'p', 'v')
        and a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated'))) as permisos_de_anon_y_authenticated,
    (select count(*) from pg_policies
      where schemaname = 'public'
        and policyname in ('users_public_insert', 'quote_public_insert', 'quote_items_public_insert')) as politicas_de_insercion_publica;
```

**3. De qué mes son las cotizaciones sin servicios y las que no cuadran.**

```sql
with
precio as (
    select qi.quote_id, sum(coalesce(ex.price, base.price * qi.quantity, 0)) as servicios
      from public.quote_items qi
      left join public."PriceVariants" ex on ex.id_variant = qi.variant_id and ex.quantity = qi.quantity
      left join public."PriceVariants" base on base.id_variant = qi.variant_id and base.quantity = 1
     group by qi.quote_id
),
extras as (select quote_id, sum(quantity * unit_price) as extras from public.quote_extra_items group by quote_id),
calculado as (
    select q.created_at, q.total, p.quote_id is null as sin_servicios,
           coalesce(p.servicios, 0) + coalesce(x.extras, 0) + coalesce(t.price, 0) as esperado
      from public.quote q
      left join precio p on p.quote_id = q.id
      left join extras x on x.quote_id = q.id
      left join public.transportation t on t.id = q.transportation_id
)
select to_char(created_at, 'YYYY-MM') as mes, sin_servicios,
       count(*) as cotizaciones,
       count(*) filter (where total <> esperado) as no_cuadran,
       count(*) filter (where total > esperado) as total_mayor_que_el_calculado,
       count(*) filter (where total < esperado) as total_menor_que_el_calculado
  from calculado
 group by 1, 2
 order by 1, 2;
```

## Anexo B · Cómo se obtuvo este diagnóstico

- **Git:** `git fetch` y comparación de 59 ramas, locales y remotas; integración de `main` en `feature/asignacion-personal` (`81cda1f`) antes de crear la rama de esta historia, con las pruebas del servidor y la web en verde.
- **Uso de tablas:** `git grep` con patrones SQL y PostgREST (`from`/`join`/`into`/`update`/`table`, `.from('t')`, relaciones `t(...)`) sobre el código de cada rama, sin contar las migraciones.
- **Base real:** solo a través de la exportación de metadatos del 30-nov y de los conteos agregados que midió el usuario el 1 y el 2 de diciembre (anexos A y A2, `cron.job`, filas cifradas y tipos de columna). Sin conexión.
- **Fuente única (D2):** instalación de todo el proyecto desde cero sobre PGlite y comparación objeto por objeto (columnas, restricciones, índices, triggers, funciones, políticas y RLS) con la exportación del 30-nov.
- **Pruebas:** reproducción de los 4 casos con el servidor real sobre PGlite; validación de las consultas de los anexos en PGlite, sobre la simulación de «Supabase hoy» (`rutaSupabaseActual()`, más `"PriceVariants"` y `quote.address`, que ninguna migración crea) o sobre el esquema de prueba de cotizaciones con datos de ejemplo.
