// Pruebas de lo que comparten la pestaña Horarios, la pestaña Resumen y el detalle del evento: el
// horario de cada actividad, la fila de una tabla de horarios y el conteo de personas por tipo de contrato. Son funciones puras: no necesitan navegador ni servidor.
//
// Ejecutar:  npm run test --workspace apps/web

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { contarPersonas, contarPorContrato, type AsignadoDto } from '../src/shared/etapasPersonal';
import { horariosDeEvento, resumirActividad } from '../src/shared/horarioEvento';

const persona = (perfilId: string, tipoContrato: AsignadoDto['tipoContrato'], etapas: AsignadoDto['etapas'] = ['carga']): AsignadoDto => ({
    perfilId, nombre: perfilId, origen: 'manual', horaInicio: null, horaFin: null, puedeQuitarse: true, etapas, tipoContrato, motivos: []
});

describe('horariosDeEvento', () => {
    it('cada actividad tiene su horario; la que no lo tiene queda sin fin y con la hora del evento sugerida', () => {
        const h = horariosDeEvento({ horaInicio: '08:08:00', horarios: { carga: { inicio: '08:08', fin: '14:12' }, organizacion: null, desmonte: { inicio: '22:00', fin: '01:00' } } });
        assert.deepEqual(h.carga, { inicio: 488, fin: 852 });
        assert.deepEqual(h.organizacion, { inicio: 488, fin: null });
        assert.deepEqual(h.desmonte, { inicio: 1320, fin: 60 });
    });

    it('no comparte objetos entre actividades', () => {
        const h = horariosDeEvento({ horaInicio: null, horarios: { carga: null, organizacion: null, desmonte: null } });
        h.carga.fin = 5;
        assert.equal(h.organizacion.fin, null);
    });
});

describe('resumirActividad', () => {
    it('un horario completo trae inicio, fin, duración y fecha de fin', () => {
        const r = resumirActividad({ inicio: 488, fin: 852 }, '2026-12-25');
        assert.deepEqual(r, { asignado: true, inicio: 488, fin: 852, duracion: 364, fechaFin: '2026-12-25' });
    });

    it('si termina después de la medianoche, la fecha de fin es la del día siguiente', () => {
        const r = resumirActividad({ inicio: 22 * 60, fin: 2 * 60 }, '2026-12-25');
        assert.equal(r.duracion, 240);
        assert.equal(r.fechaFin, '2026-12-26');
    });

    it('un horario incompleto o con horas iguales no muestra horas sueltas', () => {
        const vacio = { asignado: false, inicio: null, fin: null, duracion: null, fechaFin: null };
        assert.deepEqual(resumirActividad({ inicio: 488, fin: null }, '2026-12-25'), vacio);
        assert.deepEqual(resumirActividad({ inicio: 488, fin: 488 }, '2026-12-25'), vacio);
        assert.deepEqual(resumirActividad({ inicio: null, fin: null }, null), vacio);
    });

    it('sin fecha del evento no hay fecha de fin pero sí duración', () => {
        const r = resumirActividad({ inicio: 488, fin: 852 }, null);
        assert.equal(r.fechaFin, null);
        assert.equal(r.duracion, 364);
    });
});

describe('contarPorContrato', () => {
    it('cuenta cada tipo de contrato y agrupa aparte a quien no está en la nómina', () => {
        const c = contarPorContrato([persona('a', 'con_contrato'), persona('b', 'freelance_fijo'), persona('c', 'freelance_no_fijo'), persona('d', null)]);
        assert.deepEqual(c, { con_contrato: 1, freelance_fijo: 1, freelance_no_fijo: 1, sin: 1 });
    });

    it('una persona en varias actividades cuenta una sola vez', () => {
        const c = contarPorContrato([persona('a', 'con_contrato', ['carga', 'organizacion', 'desmonte']), persona('b', 'con_contrato')]);
        assert.equal(c.con_contrato, 2);
    });

    it('si la misma persona llega repetida cuenta una sola vez', () => {
        const c = contarPorContrato([persona('a', 'con_contrato'), persona('a', 'con_contrato', ['desmonte'])]);
        assert.equal(c.con_contrato, 1);
    });

    it('sin personal todo es cero', () => {
        assert.deepEqual(contarPorContrato([]), { con_contrato: 0, freelance_fijo: 0, freelance_no_fijo: 0, sin: 0 });
    });
});

describe('contarPersonas', () => {
    it('cuenta cada persona una sola vez aunque esté en varias actividades o llegue repetida', () => {
        assert.equal(contarPersonas([persona('a', 'con_contrato', ['carga', 'organizacion']), persona('b', null), persona('a', 'con_contrato', ['desmonte'])]), 2);
        assert.equal(contarPersonas([]), 0);
    });
});
