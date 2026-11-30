// Pruebas de lo que comparten la pestaña Horarios, la pestaña Resumen y el detalle del evento: el
// horario de cada actividad (guardado + borrador), la fila de una tabla de horarios y el conteo de
// personas por tipo de contrato. Son funciones puras: no necesitan navegador ni servidor.
//
// Ejecutar:  npm run test --workspace apps/web

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { horariosDelEvento, guardarBorradorHorario, type Almacen } from '../src/shared/borradorHorario';
import { contarPorContrato, type AsignadoDto } from '../src/shared/etapasPersonal';
import { horarioGuardado, horariosConBorrador, resumirActividad } from '../src/shared/horarioEvento';

const almacenEnMemoria = (): Almacen & { datos: Map<string, string> } => {
    const datos = new Map<string, string>();
    return {
        datos,
        getItem: (k) => datos.get(k) ?? null,
        setItem: (k, v) => void datos.set(k, v),
        removeItem: (k) => void datos.delete(k)
    };
};

const persona = (perfilId: string, tipoContrato: AsignadoDto['tipoContrato'], etapas: AsignadoDto['etapas'] = ['carga']): AsignadoDto => ({
    perfilId, nombre: perfilId, origen: 'manual', horaInicio: null, horaFin: null, puedeQuitarse: true, etapas, tipoContrato, motivos: []
});

describe('horarioGuardado y horariosConBorrador', () => {
    it('convierte las horas del evento a minutos y deja en null lo que falta', () => {
        assert.deepEqual(horarioGuardado({ horaInicio: '08:08:00', horaFin: '14:12:00' }), { inicio: 488, fin: 852 });
        assert.deepEqual(horarioGuardado({ horaInicio: '08:08:00', horaFin: null }), { inicio: 488, fin: null });
    });

    it('sin borrador las tres actividades tienen el horario guardado', () => {
        const h = horariosConBorrador({ inicio: 488, fin: 852 }, undefined);
        assert.deepEqual(h.carga, { inicio: 488, fin: 852 });
        assert.deepEqual(h.desmonte, { inicio: 488, fin: 852 });
    });

    it('el borrador cambia solo las actividades que trae y no comparte objetos con el guardado', () => {
        const guardado = { inicio: 488, fin: 852 };
        const h = horariosConBorrador(guardado, { desmonte: { inicio: 900, fin: 60 } });
        assert.deepEqual(h.desmonte, { inicio: 900, fin: 60 });
        assert.deepEqual(h.carga, guardado);
        h.carga.fin = 1;
        assert.equal(guardado.fin, 852);
    });
});

describe('horariosDelEvento', () => {
    const evento = { fecha: '2026-12-25', horaInicio: '08:08:00', horaFin: '14:12:00' };

    it('lee el borrador del navegador del evento', () => {
        const almacen = almacenEnMemoria();
        guardarBorradorHorario(7, { fecha: '2026-12-25', horarios: { organizacion: { inicio: 600, fin: 700 } }, guardadoEn: '2026-11-30T10:00:00Z' }, almacen);
        const h = horariosDelEvento(7, evento, almacen);
        assert.deepEqual(h.organizacion, { inicio: 600, fin: 700 });
        assert.deepEqual(h.carga, { inicio: 488, fin: 852 });
    });

    it('sin borrador, o con un borrador de otra fecha, quedan las horas guardadas', () => {
        const almacen = almacenEnMemoria();
        assert.deepEqual(horariosDelEvento(7, evento, almacen).carga, { inicio: 488, fin: 852 });
        guardarBorradorHorario(7, { fecha: '2026-12-24', horarios: { carga: { inicio: 1, fin: 2 } }, guardadoEn: '2026-11-30T10:00:00Z' }, almacen);
        assert.deepEqual(horariosDelEvento(7, evento, almacen).carga, { inicio: 488, fin: 852 });
    });

    it('un evento sin fecha no puede tener borrador', () => {
        const almacen = almacenEnMemoria();
        guardarBorradorHorario(7, { fecha: '2026-12-25', horarios: { carga: { inicio: 1, fin: 2 } }, guardadoEn: '2026-11-30T10:00:00Z' }, almacen);
        assert.deepEqual(horariosDelEvento(7, { ...evento, fecha: null }, almacen).carga, { inicio: 488, fin: 852 });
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
