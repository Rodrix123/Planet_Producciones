// Pruebas del HTML que comparten la pestaña Resumen y el detalle del evento: la tabla de horarios y
// el Resumen con sus estados vacíos. No necesitan navegador: solo se simula lo mínimo de `document`
// que usa esc() para escapar texto.
//
// Ejecutar:  npm run test --workspace apps/web

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import type { AsignadoDto, EventoDto } from '../src/shared/etapasPersonal';
import { mismoParaTodas, type HorariosPorActividad } from '../src/shared/horarioEvento';

let htmlTablaHorarios: typeof import('../src/shared/tablaHorarios').htmlTablaHorarios;
let htmlResumen: typeof import('../src/resumen-evento').htmlResumen;

before(async () => {
    const escapar = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    (globalThis as unknown as { document: unknown }).document = {
        createElement: () => {
            let texto = '';
            return { set textContent(v: string) { texto = v; }, get innerHTML() { return escapar(texto); } };
        }
    };
    ({ htmlTablaHorarios } = await import('../src/shared/tablaHorarios'));
    ({ htmlResumen } = await import('../src/resumen-evento'));
});

const evento = (extra: Partial<EventoDto> = {}): EventoDto => ({
    id: 1, nombre: 'Grado / Prom Night', fecha: '2026-12-25', horaInicio: '08:08', horaFin: '14:12', lugar: 'Pereira 1',
    horarios: { carga: { inicio: '08:08', fin: '14:12' }, organizacion: { inicio: '08:08', fin: '14:12' }, desmonte: { inicio: '08:08', fin: '14:12' } },
    confirmado: true, asignable: true, motivo: null, asignacionCierraEnMs: null, ...extra
});

const persona = (perfilId: string, etapas: AsignadoDto['etapas']): AsignadoDto => ({
    perfilId, nombre: `Persona ${perfilId}`, origen: 'manual', horaInicio: null, horaFin: null, puedeQuitarse: true,
    etapas, tipoContrato: 'con_contrato', motivos: []
});

const filas = (html: string): string[] => [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

describe('htmlTablaHorarios', () => {
    it('escribe una fila por actividad, en el orden Carga, Organización y Desmonte', () => {
        const h: HorariosPorActividad = mismoParaTodas({ inicio: 488, fin: 852 });
        const f = filas(htmlTablaHorarios(h, 'tabla', 'Horarios'));
        assert.equal(f.length, 4); // encabezado + 3 actividades
        assert.match(f[1], /^Carga 8:08 a\. m\. 2:12 p\. m\. 6 h 4 min$/);
        assert.match(f[2], /^Organización/);
        assert.match(f[3], /^Desmonte/);
    });

    it('una actividad sin horario completo muestra guiones, no horas sueltas', () => {
        const h: HorariosPorActividad = { ...mismoParaTodas({ inicio: 488, fin: 852 }), desmonte: { inicio: 600, fin: null } };
        const html = htmlTablaHorarios(h, 'tabla', 'Horarios');
        const desmonte = filas(html)[3];
        assert.doesNotMatch(desmonte, /10:00/);
        assert.equal((desmonte.match(/—/g) ?? []).length, 3);
        assert.match(desmonte, /Sin definir/);
    });

    it('una actividad que termina después de la medianoche lo indica', () => {
        const h: HorariosPorActividad = { ...mismoParaTodas({ inicio: 488, fin: 852 }), desmonte: { inicio: 22 * 60, fin: 60 } };
        const f = filas(htmlTablaHorarios(h, 'tabla', 'Horarios'));
        assert.match(f[3], /10:00 p\. m\. 1:00 a\. m\. \(día siguiente\) 3 h/);
        assert.doesNotMatch(f[1], /día siguiente/);
    });

    it('escapa la clase y el nombre de la tabla', () => {
        const html = htmlTablaHorarios(mismoParaTodas({ inicio: null, fin: null }), 'x"><script>', 'a<b');
        assert.doesNotMatch(html, /<script>/);
    });
});

describe('htmlResumen', () => {
    it('mientras no llega el evento ni el personal muestra que está cargando', () => {
        const html = htmlResumen(null, null);
        assert.match(html, /Cargando horarios/);
        assert.match(html, /Cargando personal/);
        assert.match(html, /Cargando evento/);
    });

    it('sin personal ni horarios muestra un estado vacío claro por actividad', () => {
        const html = htmlResumen(evento({ horaInicio: null, horaFin: null, horarios: { carga: null, organizacion: null, desmonte: null } }), []);
        assert.equal((html.match(/Sin personal asignado/g) ?? []).length, 3);
        assert.match(html, /0 personas/);
        assert.match(html, /Todavía no hay horarios asignados/);
    });

    it('agrupa el personal por actividad y cuenta cada persona una sola vez en el total', () => {
        const html = htmlResumen(evento(), [
            persona('a', ['carga', 'organizacion']),
            persona('b', ['carga']),
            persona('c', ['desmonte'])
        ]);
        assert.match(html, /Carga <span class="res-etapa-conteo">2<\/span>/);
        assert.match(html, /Organización <span class="res-etapa-conteo">1<\/span>/);
        assert.match(html, /Desmonte <span class="res-etapa-conteo">1<\/span>/);
        assert.match(html, />3 personas</);
        assert.doesNotMatch(html, /Todavía no hay horarios/);
    });

    it('el personal sin etapa se muestra aparte y cuenta en el total', () => {
        const html = htmlResumen(evento(), [persona('a', null)]);
        assert.match(html, /Sin etapa/);
        assert.match(html, />1 persona</);
    });

    it('incluye los datos del evento, Volver al evento y los accesos a editar', () => {
        const html = htmlResumen(evento(), []);
        assert.match(html, /Grado \/ Prom Night · Viernes, 25 de diciembre de 2026 · Pereira 1/);
        assert.match(html, /data-panel-volver/);
        assert.match(html, /data-res-editar="horarios"/);
        assert.match(html, /data-res-editar="personal"/);
    });

    it('escapa los nombres del personal', () => {
        const html = htmlResumen(evento(), [{ ...persona('a', ['carga']), nombre: '<img src=x>' }]);
        assert.doesNotMatch(html, /<img src=x>/);
        assert.match(html, /&lt;img src=x&gt;/);
    });
});
