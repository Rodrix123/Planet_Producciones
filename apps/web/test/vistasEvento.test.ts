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
        assert.doesNotMatch(html, /<script>/i);
    });
});

describe('htmlResumen', () => {
    // Texto de una tarjeta de actividad, sin etiquetas, para comprobar lo que se lee en pantalla.
    const tarjeta = (html: string, nombre: string): string => {
        const m = new RegExp(`<section class="res-act res-act-[\\w-]+" aria-labelledby="resAct-[\\w-]+">\\s*<div class="res-act-cabeza">(?:(?!</section>)[\\s\\S])*?<h3[^>]*>${nombre}</h3>[\\s\\S]*?</section>`).exec(html);
        assert.ok(m, `no hay tarjeta de ${nombre}`);
        return m[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    };

    it('mientras no llega el evento ni el personal muestra que está cargando', () => {
        const html = htmlResumen(null, null);
        assert.equal((html.match(/Cargando horarios/g) ?? []).length, 3);
        assert.equal((html.match(/Cargando personal/g) ?? []).length, 3);
        assert.match(html, /Cargando evento/);
        assert.doesNotMatch(html, /res-chip/); // los indicadores esperan a tener todos los datos
    });

    it('sin personal ni horarios muestra un estado vacío claro por actividad', () => {
        const html = htmlResumen(evento({ horaInicio: null, horaFin: null, horarios: { carga: null, organizacion: null, desmonte: null } }), []);
        assert.equal((html.match(/Sin personal asignado/g) ?? []).length, 3);
        assert.equal((html.match(/Sin horario asignado/g) ?? []).length, 3);
        assert.match(html, /0 actividades/);
        assert.match(html, /0 personas/);
    });

    it('una tarjeta por actividad, en su orden, con su horario y su personal', () => {
        const html = htmlResumen(evento(), [persona('a', ['carga']), persona('b', ['desmonte'])]);
        assert.deepEqual([...html.matchAll(/<h3 id="resAct-([\w-]+)"/g)].map((m) => m[1]), ['carga', 'organizacion', 'desmonte']);
        assert.match(tarjeta(html, 'Carga'), /^Carga 1 persona Horario Inicio 8:08 a\. m\. Fin 2:12 p\. m\. Duración 6 h 4 min Personal asignado Persona a$/);
        assert.match(tarjeta(html, 'Organización'), /Sin personal asignado/);
        assert.match(tarjeta(html, 'Desmonte'), /Persona b$/);
    });

    it('agrupa el personal por actividad y cuenta cada persona una sola vez en el total', () => {
        const html = htmlResumen(evento(), [
            persona('a', ['carga', 'organizacion']),
            persona('b', ['carga']),
            persona('c', ['desmonte'])
        ]);
        assert.match(tarjeta(html, 'Carga'), /^Carga 2 personas/);
        assert.match(tarjeta(html, 'Organización'), /^Organización 1 persona /);
        assert.match(tarjeta(html, 'Desmonte'), /^Desmonte 1 persona /);
        assert.match(html, /id="resTotal"><i[^>]*><\/i> 3 personas</);
        assert.match(html, /3 actividades/);
        assert.doesNotMatch(html, /Sin horario asignado/);
    });

    it('una actividad sin horario completo muestra guiones y avisa; las demás no cambian', () => {
        const html = htmlResumen(evento({ horarios: { carga: { inicio: '08:08', fin: '14:12' }, organizacion: null, desmonte: { inicio: '22:00', fin: '01:00' } } }), []);
        assert.match(tarjeta(html, 'Organización'), /Inicio — Sin definir Fin — Sin definir Duración — Sin definir.*Sin horario asignado/);
        assert.match(tarjeta(html, 'Desmonte'), /Inicio 10:00 p\. m\. Fin 1:00 a\. m\. día siguiente Duración 3 h/);
        assert.equal((html.match(/Sin horario asignado/g) ?? []).length, 1);
        assert.match(html, /2 actividades/);
    });

    it('el personal sin etapa se muestra aparte, sin horario, y cuenta en el total', () => {
        const html = htmlResumen(evento(), [persona('a', null)]);
        const sinEtapa = tarjeta(html, 'Sin etapa');
        assert.doesNotMatch(sinEtapa, /Horario/);
        assert.match(sinEtapa, /Persona a/);
        assert.match(html, /id="resTotal"><i[^>]*><\/i> 1 persona</);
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
