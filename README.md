# Planet Producciones — Cotizador VIP 2026

Monorepo del sistema de cotizaciones de **Planet Producciones**. Contiene el
frontend (`apps/web`) y el backend (`apps/server`) como workspaces
independientes, además de configuración compartida en `packages/`.

## Estructura

```
.
├── .devcontainer/         # Configuración de Dev Container
├── .github/workflows/     # CI
├── apps/
│   ├── server/            # API Express (TypeScript) — cálculo, PDF, Excel, envío de correo
│   │   ├── src/index.ts
│   │   └── test/          # pruebas con PGlite
│   └── web/               # Sitio multipágina (Vite + TypeScript): un .html por página
│       ├── src/
│       ├── institucional/ # sitio institucional (vite.config.institucional.ts)
│       └── test/
├── packages/
│   ├── config/            # tsconfig base compartido
│   ├── db/                # consultas a Supabase, validación de contacto y cifrado
│   │   └── supabase/      # migraciones con fecha y configuración de la CLI de Supabase
│   ├── api/               # andamiaje inicial (GraphQL): ninguna app lo importa
│   └── env/               # andamiaje inicial (variables de entorno): ninguna app lo importa
├── supabase/migrations/   # migraciones numeradas 0001–0014, se aplican a mano
├── docs/                  # base de datos y sitio institucional
├── docker-compose.yml
└── package.json           # workspaces raíz
```

El orden de las dos carpetas de migraciones está en `docs/base-de-datos/instalacion.md`.

## Requisitos

- Node.js >= 18
- npm >= 9

## Instalación

```bash
npm install
```

Esto instala las dependencias de todos los workspaces (`apps/*` y
`packages/*`).

## Desarrollo

```bash
# Web y API a la vez: solo abre el puerto 5173
npm run dev

# Solo la API, también en el 5173 (para probarla sin la web; cierra antes `npm run dev`)
npm run dev:server
```

Abrir la app en http://localhost:5173 (Vite). El navegador no ejecuta
TypeScript directamente, por eso `apps/web/index.html` no funciona abierto
con doble clic ni con Live Server sin compilar.

## Build de producción

```bash
npm run build
npm start
```

Tras el build, el servidor sirve también el frontend compilado en
http://localhost:5173.

El servidor se compila en **un solo archivo** (`apps/server/dist/index.js`, con esbuild; ver
`apps/server/scripts/build.mjs`) que ya incluye el paquete `@my-app/db` del monorepo. Antes se usaba
solo `tsc` y el servidor compilado se caía al arrancar porque Node no puede cargar ese paquete (es
TypeScript sin compilar). `npm run test:arranque --workspace apps/server` compila el servidor y lo
arranca de verdad para comprobarlo.

### Pruebas

```bash
npm test --workspace apps/server
npm test --workspace apps/web
```

Las del servidor usan un PostgreSQL embebido (PGlite) con el esquema de producción: no tocan la base
real ni mandan correos.

### Live Server (VS Code)

`.vscode/settings.json` apunta Live Server a `apps/web/dist`. Ejecuta
`npm run build:web` antes de pulsar "Go Live".

## Variables de entorno

Copia `apps/server/.env.example` a `apps/server/.env` y completa los valores
reales (usuario/clave SMTP, correo de destino, puerto).

- `UPLOADS_DIR`: carpeta de los **contratos firmados**. En producción debe ser un disco persistente.
- `EMAIL_CA_FILE` / `EMAIL_TLS_INSECURE`: el certificado de Gmail se verifica siempre. Si tu red lo
  intercepta (error `self-signed certificate in certificate chain`), usa `EMAIL_CA_FILE` con el
  certificado raíz del antivirus/proxy, o `EMAIL_TLS_INSECURE=true` solo en desarrollo.
- `TRUST_PROXY`: ponlo en `true` si el servidor corre detrás de nginx o un balanceador. El servidor limita los
  intentos de inicio de sesión (8 fallos por correo e IP cada 15 min), las cotizaciones públicas (40 por hora)
  y los PQRS (10 por hora) por cada IP; sin esta variable detrás de un proxy todos los visitantes parecerían
  la misma IP.

## Docker

```bash
docker compose up --build
```

Levanta el backend y el frontend (servido por Nginx). Solo se publica el puerto 5173
(http://localhost:5173): Nginx reenvía `/api` al backend dentro de la red de Docker.

Los contratos firmados se guardan en el volumen `contratos_firmados` (montado en `/app/uploads`), así
que **sobreviven a volver a desplegar**. Haz copia de seguridad de ese volumen:

```bash
docker run --rm -v planet_contratos_firmados:/datos -v "$PWD":/copia alpine tar czf /copia/contratos-firmados.tgz -C /datos .
```

(el prefijo del nombre del volumen es el de la carpeta del proyecto; verifícalo con `docker volume ls`).

## Funcionalidad

El sitio permite armar una cotización de producción técnica/eventos VIP,
calcular el total en vivo, generar un PDF con marca de agua y un Excel
ejecutivo del lado del cliente, y opcionalmente enviar la cotización al
backend, que reenvía por correo el PDF/Excel a la gerencia.

> Esta migración solo reorganiza el proyecto en un monorepo `apps/web` +
> `apps/server` y convierte el código a TypeScript. No se modificó el
> estilo visual ni el comportamiento funcional original.