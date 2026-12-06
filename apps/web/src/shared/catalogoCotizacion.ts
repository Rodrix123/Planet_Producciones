// Catálogo de precios: antes vivía como HTML fijo en cotizador.html; ahora se trae en
// vivo de la base de datos (inventory/inventory_variants/venue/transportation) y este
// módulo construye el formulario dinámicamente. Se usa tanto en el cotizador público
// como en el editor de servicios del panel de Maritza.
import { apiUrl } from './api';

// Un precio según la cantidad pedida.
export interface TramoPrecio {
    cantidad: number;
    precio: number;
}

// Una opción concreta de un servicio, con su precio y su descripción.
export interface VarianteCatalogo {
    id: number;
    simpleDescription: string;
    detailedDescription: string;
    price: number;
    /** Tramos de cantidad/precio (ej. "x8" a un precio, "x12" a otro). Casi todas las
     *  variantes solo tienen un tramo (cantidad=1, precio=price). */
    tramos: TramoPrecio[];
}

// Un servicio del catálogo y cómo se elige en el formulario (lista, casilla o cantidad). En las
// listas, si lo elegido se cobra por unidad y su categoría lo admite, aparece un selector de cantidad.
export interface InventoryCatalogo {
    id: number;
    name: string;
    type: string;
    controlType: 'select' | 'checkbox' | 'qty';
    variants: VarianteCatalogo[];
}

// Lo que devuelve /api/catalogo: sedes, transporte por ciudad y servicios.
export interface Catalogo {
    venues: { id: number; name: string; city: string | null }[];
    transportation: { id: number; city: string; price: number }[];
    inventory: InventoryCatalogo[];
}

// Un servicio elegido por el cliente, con el precio unitario que se le aplicó.
export interface ItemSeleccionado {
    variantId: number;
    cantidad: number;
    tag: string;
    nombre: string;
    descripcion: string;
    precioUnit: number;
    nota?: string;
}

// Resultado del cálculo: total y servicios elegidos.
export interface ResultadoCatalogo {
    total: number;
    itemsSeleccionados: ItemSeleccionado[];
}

// Pesos colombianos sin decimales.
const formatterCOP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 });

/** Tope de unidades por servicio en pantalla (la base admite más; esto evita errores de digitación). */
export const MAX_CANTIDAD_SERVICIO = 999;

/**
 * Categorías del catálogo donde en un evento real se piden varias unidades del mismo elemento
 * (mesas y sillas, chispones, bolas de espejos, carpas, pantallas laterales...). Los paquetes
 * —sonido, iluminación, tarima, pista, truss— se cotizan como un todo y siguen siendo de una unidad.
 * Se compara por el inicio del nombre de la categoría, sin tildes ni mayúsculas.
 */
const CATEGORIAS_CON_CANTIDAD = ['mobiliario', 'efectos', 'carpas', 'controladores', 'pantallas'];

function normalizar(texto: string): string {
    return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/**
 * true si la variante se puede pedir en varias unidades: su categoría lo admite y se cobra por
 * unidad (un solo tramo, el de 1 unidad). Las que tienen tramos fijos (ej. "Par led x8 / x12",
 * "Criojet x2") ya traen su cantidad en la opción: con otra cantidad la base no tendría precio.
 */
function sePideEnCantidad(inv: InventoryCatalogo, v: VarianteCatalogo): boolean {
    const tipo = normalizar(inv.type || '');
    if (!CATEGORIAS_CON_CANTIDAD.some((c) => tipo.startsWith(c))) return false;
    return v.tramos.length === 0 || (v.tramos.length === 1 && v.tramos[0].cantidad === 1);
}

/** Igual que sePideEnCantidad, buscando la variante por id (para las listas ya guardadas). */
export function permiteCantidad(catalogo: Catalogo, variantId: number): boolean {
    for (const inv of catalogo.inventory) {
        // La API entrega los ids (bigint) como texto: se comparan como número.
        const v = inv.variants.find((x) => Number(x.id) === Number(variantId));
        if (v) return sePideEnCantidad(inv, v);
    }
    return false;
}

/** Entero entre 1 y `max`; lo vacío o inválido vuelve a 1. */
export function acotarCantidad(valor: unknown, max = MAX_CANTIDAD_SERVICIO): number {
    const n = Math.floor(Number(valor));
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(n, max);
}

/**
 * Selector de cantidad (− número +). Los botones solo cambian el número y avisan con un evento
 * `input`, así quien escucha el formulario recalcula igual que si se hubiera escrito a mano.
 */
export function htmlSelectorCantidad(opciones: { id?: string; clase: string; valor: number; max: number; etiqueta: string; deshabilitado?: boolean }): string {
    const apagado = !!opciones.deshabilitado;
    return `
        <div class="selector-cantidad${apagado ? ' apagado' : ''}" role="group" aria-label="${opciones.etiqueta}"${apagado ? ' title="Elige una opción para indicar la cantidad"' : ''}>
            <button type="button" class="selector-cantidad-btn" data-paso="-1" aria-label="Quitar una unidad"${apagado || opciones.valor <= 1 ? ' disabled' : ''}><i class="fa-solid fa-minus" aria-hidden="true"></i></button>
            <input type="number" ${opciones.id ? `id="${opciones.id}"` : ''} class="${opciones.clase}" inputmode="numeric" pattern="[0-9]*"
                min="1" max="${opciones.max}" step="1" value="${opciones.valor}" aria-label="${opciones.etiqueta}"${apagado ? ' disabled' : ''}>
            <button type="button" class="selector-cantidad-btn" data-paso="1" aria-label="Agregar una unidad"${apagado || opciones.valor >= opciones.max ? ' disabled' : ''}><i class="fa-solid fa-plus" aria-hidden="true"></i></button>
        </div>
    `;
}

/** Deshabilita "−" en 1 y "+" en el máximo (y los dos si el selector está apagado), para que no
 *  parezcan botones que no responden. */
export function sincronizarSelectorCantidad(input: HTMLInputElement): void {
    const grupo = input.closest<HTMLElement>('.selector-cantidad');
    if (!grupo) return;
    const valor = Number.parseInt(input.value, 10) || 1;
    const max = Number(input.max) || MAX_CANTIDAD_SERVICIO;
    const menos = grupo.querySelector<HTMLButtonElement>('[data-paso="-1"]');
    const mas = grupo.querySelector<HTMLButtonElement>('[data-paso="1"]');
    if (menos) menos.disabled = input.disabled || valor <= 1;
    if (mas) mas.disabled = input.disabled || valor >= max;
    grupo.classList.toggle('apagado', input.disabled);
    if (input.disabled) grupo.setAttribute('title', 'Elige una opción para indicar la cantidad');
    else grupo.removeAttribute('title');
}

/**
 * Conecta, una sola vez por contenedor, los botones − / + de los selectores de cantidad que haya
 * (o haya después) dentro de él, y deja el número dentro del rango al salir del campo.
 */
export function activarSelectoresCantidad(contenedor: HTMLElement): void {
    if (contenedor.dataset.selectoresCantidad === '1') return;
    contenedor.dataset.selectoresCantidad = '1';

    contenedor.addEventListener('click', (ev) => {
        const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.selector-cantidad-btn');
        if (!btn || !contenedor.contains(btn)) return;
        const input = btn.parentElement?.querySelector<HTMLInputElement>('input[type="number"]');
        if (!input) return;
        const max = Number(input.max) || MAX_CANTIDAD_SERVICIO;
        const siguiente = acotarCantidad((Number.parseInt(input.value, 10) || 1) + Number(btn.dataset.paso), max);
        if (String(siguiente) === input.value) return;
        input.value = String(siguiente);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Al confirmar lo escrito (Enter, salir del campo) el número vuelve al rango: 0 o vacío → 1, 5000 → máximo.
    const acotarEscrito = (ev: Event) => {
        const input = ev.target as HTMLInputElement;
        if (!input.matches?.('.selector-cantidad input[type="number"]')) return;
        const acotada = String(acotarCantidad(input.value, Number(input.max) || MAX_CANTIDAD_SERVICIO));
        if (acotada === input.value) return;
        input.value = acotada;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    contenedor.addEventListener('change', acotarEscrito);
    contenedor.addEventListener('focusout', acotarEscrito);

    contenedor.addEventListener('input', (ev) => {
        const input = ev.target as HTMLInputElement;
        if (input.matches?.('.selector-cantidad input[type="number"]')) sincronizarSelectorCantidad(input);
    });
}

// "EQUIPOS DE SONIDO" -> "Equipos de Sonido" (las palabras cortas como "de" quedan en minúscula).
function tituloLegible(tipo: string): string {
    return tipo
        .toLowerCase()
        .split(' ')
        .map((p) => (p.length > 2 ? p.charAt(0).toUpperCase() + p.slice(1) : p))
        .join(' ');
}

// El catálogo se descarga una sola vez por carga de página.
let catalogoCache: Catalogo | null = null;

/**
 * Devuelve el catálogo, usando la copia en memoria si ya se descargó.
 */
export async function obtenerCatalogo(): Promise<Catalogo> {
    if (catalogoCache) return catalogoCache;
    const res = await fetch(apiUrl('/api/catalogo'));
    catalogoCache = (await res.json()) as Catalogo;
    return catalogoCache;
}

/**
 * Secciones del catálogo en el cotizador: agrupan las categorías de la base (inventory.type) por lo
 * que el cliente busca —sonido, luces, efectos...—. Cada categoría cae en la primera sección cuyo
 * prefijo coincida (sin tildes ni mayúsculas). Una categoría nueva que no esté aquí aparece sola como
 * sección propia al final, con su nombre, sin tocar código.
 */
interface SeccionCatalogo {
    clave: string;
    titulo: string;
    icono: string;
    tipos: string[];
}

const SECCIONES_CATALOGO: SeccionCatalogo[] = [
    { clave: 'sonido', titulo: 'Sonido', icono: 'fa-solid fa-volume-high', tipos: ['sonido'] },
    { clave: 'dj', titulo: 'Equipos para DJ', icono: 'fa-solid fa-headphones', tipos: ['controladores'] },
    { clave: 'luces', titulo: 'Iluminación y luces', icono: 'fa-solid fa-lightbulb', tipos: ['iluminacion', 'luces'] },
    { clave: 'pantallas', titulo: 'Pantallas LED', icono: 'fa-solid fa-tv', tipos: ['pantallas'] },
    { clave: 'efectos', titulo: 'Efectos especiales', icono: 'fa-solid fa-wand-magic-sparkles', tipos: ['efectos'] },
    { clave: 'montaje', titulo: 'Montaje y estructuras', icono: 'fa-solid fa-campground', tipos: ['carpas', 'estructura', 'pisos'] },
    { clave: 'mobiliario', titulo: 'Mobiliario', icono: 'fa-solid fa-couch', tipos: ['mobiliario'] },
    { clave: 'otros', titulo: 'Otros servicios', icono: 'fa-solid fa-bolt', tipos: ['otros'] }
];

/** Agrupa los servicios por sección, en el orden de SECCIONES_CATALOGO y, dentro de cada una, por nombre. */
function agruparPorSeccion(servicios: InventoryCatalogo[]): { seccion: SeccionCatalogo; servicios: InventoryCatalogo[] }[] {
    const grupos = new Map<string, { seccion: SeccionCatalogo; servicios: InventoryCatalogo[] }>();
    const extras: SeccionCatalogo[] = [];
    for (const inv of servicios) {
        const tipo = normalizar(inv.type || '');
        let seccion = SECCIONES_CATALOGO.find((s) => s.tipos.some((t) => tipo.startsWith(t)));
        if (!seccion) {
            const clave = 'tipo-' + tipo.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
            seccion = extras.find((s) => s.clave === clave);
            if (!seccion) {
                seccion = { clave, titulo: tituloLegible(inv.type || 'Otros servicios'), icono: 'fa-solid fa-star', tipos: [] };
                extras.push(seccion);
            }
        }
        if (!grupos.has(seccion.clave)) grupos.set(seccion.clave, { seccion, servicios: [] });
        grupos.get(seccion.clave)!.servicios.push(inv);
    }
    const orden = [...SECCIONES_CATALOGO, ...extras].map((s) => s.clave);
    const nombre = (i: InventoryCatalogo) => i.name || tituloLegible(i.type);
    return [...grupos.values()]
        .sort((a, b) => orden.indexOf(a.seccion.clave) - orden.indexOf(b.seccion.clave))
        .map((g) => ({ ...g, servicios: g.servicios.sort((a, b) => nombre(a).localeCompare(nombre(b), 'es', { numeric: true })) }));
}

/** Dibuja los controles del catálogo (selects / checkboxes / cantidades) dentro de `contenedor`. */
export function renderCatalogoEnContenedor(contenedor: HTMLElement, catalogo: Catalogo): void {
    const selects = catalogo.inventory.filter((i) => i.controlType === 'select');
    // Dentro de cada lista, lo más económico primero (a igual precio, por nombre).
    const precioDe = (i: InventoryCatalogo) => i.variants[0]?.price ?? 0;
    const porPrecio = (a: InventoryCatalogo, b: InventoryCatalogo) => precioDe(a) - precioDe(b)
        || (a.name || '').localeCompare(b.name || '', 'es', { numeric: true });
    const checkboxes = catalogo.inventory.filter((i) => i.controlType === 'checkbox').sort(porPrecio);
    const qtys = catalogo.inventory.filter((i) => i.controlType === 'qty').sort(porPrecio);

    const htmlCampo = (inv: InventoryCatalogo) => {
        const conCantidad = inv.variants.some((v) => sePideEnCantidad(inv, v));
        const nombre = (inv.name || tituloLegible(inv.type)).replace(/"/g, '&quot;');
        const select = `
            <select id="inv-${inv.id}" class="precio-select" data-tag="${inv.type}">
                <option value="" data-precio="0" data-variant-id="" selected>No incluir</option>
                ${inv.variants.flatMap((v) => {
                    const tramos = v.tramos.length > 0 ? v.tramos : [{ cantidad: 1, precio: v.price }];
                    const variasOpciones = tramos.length > 1;
                    const porUnidad = sePideEnCantidad(inv, v);
                    return tramos.map((t) => ({ v, t, variasOpciones, porUnidad }));
                }).sort((a, b) => a.t.precio - b.t.precio
                    || a.v.simpleDescription.localeCompare(b.v.simpleDescription, 'es', { numeric: true })
                ).map(({ v, t, variasOpciones, porUnidad }) => `
                        <option value="${v.id}_${t.cantidad}" data-variant-id="${v.id}" data-cantidad="${t.cantidad}" data-precio="${t.precio}"${porUnidad ? ' data-por-unidad="1"' : ''} data-incluye="${(v.detailedDescription || '').replace(/"/g, '&quot;')}">
                            ${v.simpleDescription}${variasOpciones ? ` (x${t.cantidad})` : ''} — ${formatterCOP.format(t.precio)}${porUnidad ? ' c/u' : ''}
                        </option>
                    `).join('')}
            </select>`;
        // Con cantidad: la lista y, a su derecha y siempre visible, el selector de cantidad (apagado
        // hasta que se elige algo que se cobra por unidad). Debajo, el subtotal cuando hay más de una.
        return `
        <div class="campo-servicio">
            <label for="inv-${inv.id}">${inv.name || tituloLegible(inv.type)}</label>
            ${conCantidad ? `
            <div class="campo-servicio-fila">
                ${select}
                ${htmlSelectorCantidad({ id: `inv-${inv.id}-unidades`, clase: 'precio-cantidad', valor: 1, max: MAX_CANTIDAD_SERVICIO, etiqueta: `Cantidad de ${nombre}`, deshabilitado: true })}
            </div>
            <small class="cantidad-servicio-subtotal" id="inv-${inv.id}-subtotal" aria-live="polite"></small>` : select}
            <small class="field-hint" id="inv-${inv.id}-hint"></small>
        </div>
    `;
    };

    // Servicios agrupados por sección (Sonido, Iluminación y luces, Efectos...). Todo dentro de un
    // solo bloque .form-group: el cotizador por pasos sigue mostrando un único paso "Servicios".
    const secciones = agruparPorSeccion(selects);
    const htmlSelects = secciones.map(({ seccion, servicios }) => `
        <section class="catalogo-seccion" id="cat-sec-${seccion.clave}" data-seccion="${seccion.clave}" aria-labelledby="cat-sec-${seccion.clave}-titulo">
            <h3 class="catalogo-seccion-titulo" id="cat-sec-${seccion.clave}-titulo">
                <span class="catalogo-seccion-icono" aria-hidden="true"><i class="${seccion.icono}"></i></span>
                <span>${seccion.titulo}</span>
            </h3>
            <div class="grid-2 catalogo-servicios">${servicios.map(htmlCampo).join('')}</div>
        </section>`).join('');

    const htmlCheckboxes = checkboxes.map((inv) => {
        const v = inv.variants[0];
        if (!v) return '';
        return `
            <label class="checkbox-label">
                <input type="checkbox" class="precio-check" id="inv-${inv.id}" data-tag="${inv.type}"
                    data-variant-id="${v.id}" data-nombre="${v.simpleDescription}" data-precio="${v.price}"
                    data-incluye="${(v.detailedDescription || '').replace(/"/g, '&quot;')}">
                <span>${v.simpleDescription} (+${formatterCOP.format(v.price)})</span>
            </label>
        `;
    }).join('');

    const htmlQtys = qtys.map((inv) => {
        const v = inv.variants[0];
        if (!v) return '';
        return `
            <div class="qty-row">
                <div class="qty-name">${v.simpleDescription} <span class="qty-price">(${formatterCOP.format(v.price)} c/u)</span></div>
                <input type="number" class="precio-qty" id="inv-${inv.id}" data-tag="${inv.type}"
                    data-variant-id="${v.id}" data-nombre="${v.simpleDescription}" data-precio-unit="${v.price}"
                    min="0" step="1" value="0">
            </div>
        `;
    }).join('');

    contenedor.innerHTML = `
        <div class="form-group">
            <div class="form-section-title"><i class="fa-solid fa-sliders"></i> Servicios</div>
            ${htmlSelects}
        </div>
        ${htmlCheckboxes ? `
        <div class="form-group">
            <div class="form-section-title"><i class="fa-solid fa-wand-magic-sparkles"></i> Efectos y extras</div>
            <div class="checkbox-box">${htmlCheckboxes}</div>
        </div>` : ''}
        ${htmlQtys ? `
        <div class="form-group">
            <div class="form-section-title"><i class="fa-solid fa-chair"></i> Mobiliario y cantidades</div>
            <div class="qty-box">${htmlQtys}</div>
        </div>` : ''}
    `;

    activarSelectoresCantidad(contenedor);
}

/** El selector de cantidad que acompaña a un <select> del catálogo, si esa categoría lo tiene. */
function cantidadDeSelect(select: HTMLSelectElement): HTMLInputElement | null {
    return select.id ? document.getElementById(`${select.id}-unidades`) as HTMLInputElement | null : null;
}

// Lo que incluye un paquete, guardado en el atributo data-incluye del control.
function obtenerIncluye(el: Element): string {
    return el.getAttribute('data-incluye') || '';
}

/** Igual que antes: escanea los controles ya dibujados y calcula total + ítems seleccionados. */
export function calcularDesdeCatalogo(contenedor: ParentNode): ResultadoCatalogo {
    let total = 0;
    const itemsSeleccionados: ItemSeleccionado[] = [];

    contenedor.querySelectorAll<HTMLSelectElement>('select.precio-select').forEach((select) => {
        const hint = select.id ? document.getElementById(`${select.id}-hint`) : null;
        const opt = select.options[select.selectedIndex];
        const incluye = opt ? obtenerIncluye(opt) : '';
        if (hint) hint.innerHTML = (select.selectedIndex > 0 && incluye) ? `<strong>Incluye:</strong> ${incluye}` : '';

        const variantId = opt?.getAttribute('data-variant-id');
        const precio = Number.parseFloat(opt?.getAttribute('data-precio') || '') || 0;
        const elegido = !!variantId && select.selectedIndex > 0 && precio > 0;

        // El selector de cantidad está siempre a la derecha de la lista; se enciende solo cuando lo
        // elegido se cobra por unidad. Apagado vuelve a 1 para no mostrar una cantidad que no aplica.
        const porUnidad = elegido && opt.getAttribute('data-por-unidad') === '1';
        const inputCantidad = cantidadDeSelect(select);
        const subtotal = select.id ? document.getElementById(`${select.id}-subtotal`) : null;
        if (inputCantidad) {
            inputCantidad.disabled = !porUnidad;
            if (!porUnidad) inputCantidad.value = '1';
            sincronizarSelectorCantidad(inputCantidad);
        }
        if (subtotal) subtotal.textContent = '';

        if (!elegido) return;

        if (porUnidad && inputCantidad) {
            const unidades = acotarCantidad(inputCantidad.value);
            if (subtotal && unidades > 1) {
                subtotal.textContent = `${unidades} × ${formatterCOP.format(precio)} = ${formatterCOP.format(precio * unidades)}`;
            }
            total += precio * unidades;
            itemsSeleccionados.push({
                variantId: Number(variantId),
                cantidad: unidades,
                tag: select.dataset.tag || 'SERVICIO',
                nombre: opt.textContent?.split(' — ')[0].trim() || '',
                descripcion: incluye,
                precioUnit: precio
            });
            return;
        }
        // El precio del tramo elegido es el TOTAL de ese tramo (ej. "x8" = $600.000),
        // no un precio por unidad; se reparte entre la cantidad para que el resto de
        // la app (que multiplica precioUnit * cantidad) reconstruya el mismo total.
        const cantidad = Number.parseInt(opt.getAttribute('data-cantidad') || '1', 10) || 1;

        total += precio;
        itemsSeleccionados.push({
            variantId: Number(variantId),
            cantidad,
            tag: select.dataset.tag || 'SERVICIO',
            nombre: opt.textContent?.split(' — ')[0].trim() || '',
            descripcion: incluye,
            precioUnit: precio / cantidad
        });
    });

    contenedor.querySelectorAll<HTMLInputElement>('input.precio-check').forEach((chk) => {
        if (!chk.checked) return;
        const variantId = chk.getAttribute('data-variant-id');
        const precio = Number.parseFloat(chk.getAttribute('data-precio') || '') || 0;
        if (!variantId || precio <= 0) return;

        total += precio;
        itemsSeleccionados.push({
            variantId: Number(variantId),
            cantidad: 1,
            tag: chk.dataset.tag || 'SERVICIO',
            nombre: chk.dataset.nombre || '',
            descripcion: obtenerIncluye(chk),
            precioUnit: precio
        });
    });

    contenedor.querySelectorAll<HTMLInputElement>('input.precio-qty').forEach((input) => {
        const cantidad = Number.parseInt(input.value, 10) || 0;
        const variantId = input.getAttribute('data-variant-id');
        if (cantidad <= 0 || !variantId) return;
        const precioUnit = Number.parseFloat(input.getAttribute('data-precio-unit') || '') || 0;
        if (precioUnit <= 0) return;

        total += cantidad * precioUnit;
        itemsSeleccionados.push({
            variantId: Number(variantId),
            cantidad,
            tag: input.dataset.tag || 'SERVICIO',
            nombre: input.dataset.nombre || '',
            descripcion: obtenerIncluye(input),
            precioUnit
        });
    });

    return { total, itemsSeleccionados };
}

/**
 * Pre-marca los controles del catálogo ya dibujado con una lista de ítems ya guardada
 * (reabrir una cotización para editarla). Hace match por variantId — mucho más simple
 * y confiable que adivinar por texto. Los ítems que no calcen con ningún control del
 * catálogo (ítems manuales) se devuelven aparte para no perderlos.
 */
export function preseleccionarCatalogo(contenedor: ParentNode, items: ItemSeleccionado[]): ItemSeleccionado[] {
    const restantes = [...items];

    function tomar(variantId: number): ItemSeleccionado | undefined {
        const idx = restantes.findIndex((i) => i.variantId === variantId);
        if (idx === -1) return undefined;
        return restantes.splice(idx, 1)[0];
    }

    // Una variante puede tener varias opciones (una por tramo de cantidad): hay que
    // calzar variantId Y cantidad para marcar el tramo exacto que se había guardado.
    function tomarConCantidad(variantId: number, cantidad: number): ItemSeleccionado | undefined {
        const idx = restantes.findIndex((i) => i.variantId === variantId && i.cantidad === cantidad);
        if (idx === -1) return undefined;
        return restantes.splice(idx, 1)[0];
    }

    contenedor.querySelectorAll<HTMLSelectElement>('select.precio-select').forEach((select) => {
        for (const opt of Array.from(select.options)) {
            const variantId = opt.getAttribute('data-variant-id');
            if (!variantId) continue;
            // Lo que se cobra por unidad calza con cualquier cantidad: la cantidad va al selector.
            if (opt.getAttribute('data-por-unidad') === '1') {
                const item = tomar(Number(variantId));
                if (!item) continue;
                select.value = opt.value;
                const inputCantidad = cantidadDeSelect(select);
                if (inputCantidad) {
                    inputCantidad.value = String(acotarCantidad(item.cantidad));
                    sincronizarSelectorCantidad(inputCantidad);
                }
                break;
            }
            const cantidad = Number.parseInt(opt.getAttribute('data-cantidad') || '1', 10) || 1;
            if (tomarConCantidad(Number(variantId), cantidad)) {
                select.value = opt.value;
                break;
            }
        }
    });

    contenedor.querySelectorAll<HTMLInputElement>('input.precio-check').forEach((chk) => {
        const variantId = chk.getAttribute('data-variant-id');
        if (variantId && tomar(Number(variantId))) chk.checked = true;
    });

    contenedor.querySelectorAll<HTMLInputElement>('input.precio-qty').forEach((input) => {
        const variantId = input.getAttribute('data-variant-id');
        if (!variantId) return;
        const item = tomar(Number(variantId));
        if (item) input.value = String(item.cantidad);
    });

    return restantes;
}
