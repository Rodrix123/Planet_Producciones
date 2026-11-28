// Pruebas de la pestaña Horarios del panel del evento: cálculo de horarios (duración, eventos que
// terminan al día siguiente, ajustes rápidos), horario de cada actividad (estado, contador, cambios
// sin aplicar), qué se guarda con "Guardar y continuar" y el borrador. Son funciones puras: no
// necesitan navegador ni servidor.
//
// Ejecutar:  npm run test --workspace apps/web

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    a12Horas,
    actividadesDistintas,
    AJUSTES_HORAS,
    AJUSTES_MINUTOS,
    ajustarDuracion,
    aHora,
    aMinutos,
    cambiarFin,
    cambiarInicio,
    contarAsignadas,
    de12Horas,
    duracion,
    DURACION_MAXIMA,
    estadoDeActividad,
    etiquetaAjuste,
    evaluarGuardado,
    fechaDeFin,
    formatearDuracion,
    formatearFechaMedia,
    formatearHora12,
    horarioRegistrado,
    MENSAJE_EVENTO_SIN_INICIO,
    MENSAJE_HORARIOS_DISTINTOS,
    mensajeOtroInicio,
    mensajeSinAplicar,
    mensajeSinAsignar,
    mismoParaTodas,
    nombresDeActividades,
    ORDEN_ACTIVIDADES,
    problemaDelHorario,
    sumarDias,
    terminaAlDiaSiguiente,
    type Horario,
    type HorariosPorActividad
} from '../src/shared/horarioEvento';
import { borrarBorradorHorario, guardarBorradorHorario, leerBorradorHorario, type Almacen, type BorradorHorario } from '../src/shared/borradorHorario';

/** "21:00" -> minutos, para escribir los casos como se leen. */
const m = (hora: string): number => {
    const minutos = aMinutos(hora);
    assert.notEqual(minutos, null, `hora mal escrita en la prueba: ${hora}`);
    return minutos as number;
};
const h = (inicio: string | null, fin: string | null): Horario => ({ inicio: inicio === null ? null : m(inicio), fin: fin === null ? null : m(fin) });
const horas = (x: Horario | null): [string | null, string | null] | null =>
    x === null ? null : [x.inicio === null ? null : aHora(x.inicio), x.fin === null ? null : aHora(x.fin)];

describe('horas: formato del servidor y de 12 horas', () => {
    it('lee HH:MM y HH:MM:SS y rechaza lo que no es una hora', () => {
        assert.equal(aMinutos('21:00'), 1260);
        assert.equal(aMinutos('21:00:00'), 1260);
        assert.equal(aMinutos('00:00'), 0);
        assert.equal(aMinutos('23:59'), 1439);
        for (const malo of ['24:00', '9:00', '21:60', '', 'abc', null, undefined]) assert.equal(aMinutos(malo), null, String(malo));
    });

    it('escribe HH:MM dando la vuelta al día', () => {
        assert.equal(aHora(1260), '21:00');
        assert.equal(aHora(0), '00:00');
        assert.equal(aHora(1440 + 5), '00:05');
        assert.equal(aHora(-5), '23:55');
    });

    it('convierte a 12 horas: medianoche es 12 a. m. y mediodía 12 p. m.', () => {
        assert.deepEqual(a12Horas(0), { hora: 12, minuto: 0, periodo: 'am' });
        assert.deepEqual(a12Horas(65), { hora: 1, minuto: 5, periodo: 'am' });
        assert.deepEqual(a12Horas(720), { hora: 12, minuto: 0, periodo: 'pm' });
        assert.deepEqual(a12Horas(1260), { hora: 9, minuto: 0, periodo: 'pm' });
        assert.equal(formatearHora12(1260), '9:00 p. m.');
        assert.equal(formatearHora12(0), '12:00 a. m.');
        assert.equal(formatearHora12(725), '12:05 p. m.');
    });

    it('ida y vuelta entre 24 y 12 horas para todos los minutos del día', () => {
        for (let minuto = 0; minuto < 1440; minuto += 1) assert.equal(de12Horas(a12Horas(minuto)), minuto);
    });
});

describe('duración y eventos que terminan al día siguiente', () => {
    it('9:00 p. m. a 1:00 a. m. dura 4 horas y termina al día siguiente (el ejemplo del diseño)', () => {
        const horario = h('21:00', '01:00');
        assert.equal(duracion(horario), 240);
        assert.equal(formatearDuracion(240), '4 horas');
        assert.equal(terminaAlDiaSiguiente(horario), true);
        assert.equal(fechaDeFin('2026-11-29', horario), '2026-11-30');
        assert.equal(formatearFechaMedia('2026-11-30'), '30 nov. 2026');
    });

    it('un horario dentro del mismo día termina en la fecha del evento', () => {
        const horario = h('08:00', '12:30');
        assert.equal(duracion(horario), 270);
        assert.equal(terminaAlDiaSiguiente(horario), false);
        assert.equal(fechaDeFin('2026-11-29', horario), '2026-11-29');
    });

    it('terminar a medianoche (00:00) es terminar al día siguiente', () => {
        const horario = h('20:00', '00:00');
        assert.equal(duracion(horario), 240);
        assert.equal(fechaDeFin('2026-11-29', horario), '2026-11-30');
    });

    it('cambia bien de mes, de año y respeta los años bisiestos', () => {
        const noche = h('22:00', '02:00');
        assert.equal(fechaDeFin('2026-12-31', noche), '2027-01-01');
        assert.equal(fechaDeFin('2026-11-30', noche), '2026-12-01');
        assert.equal(fechaDeFin('2028-02-28', noche), '2028-02-29');
        assert.equal(fechaDeFin('2027-02-28', noche), '2027-03-01');
        assert.equal(sumarDias('2026-11-29', 1), '2026-11-30');
    });

    it('nunca hay duraciones negativas: inicio igual al fin no es un horario válido', () => {
        assert.equal(duracion(h('21:00', '21:00')), null);
        for (let inicio = 0; inicio < 1440; inicio += 7) {
            for (let fin = 0; fin < 1440; fin += 11) {
                const d = duracion({ inicio, fin });
                if (inicio === fin) assert.equal(d, null);
                else assert.ok(d !== null && d >= 1 && d <= DURACION_MAXIMA, `${inicio} -> ${fin}: ${d}`);
            }
        }
    });

    it('sin hora de inicio o de finalización no hay duración ni fecha de fin', () => {
        assert.equal(duracion(h('21:00', null)), null);
        assert.equal(duracion(h(null, '01:00')), null);
        assert.equal(fechaDeFin('2026-11-29', h('21:00', null)), null);
        assert.equal(terminaAlDiaSiguiente(h(null, '01:00')), false);
    });
});

describe('ajustes rápidos: Extender y Quitar desde el inicio', () => {
    it('extender mueve la hora de finalización y conserva el inicio', () => {
        assert.deepEqual(horas(ajustarDuracion(h('21:00', '01:00'), 30)), ['21:00', '01:30']);
        assert.deepEqual(horas(ajustarDuracion(h('21:00', '01:00'), 5 * 60)), ['21:00', '06:00']);
    });

    it('extender puede pasar la medianoche y quitar puede devolverlo al mismo día', () => {
        const extendido = ajustarDuracion(h('21:00', '23:30'), 60) as Horario;
        assert.deepEqual(horas(extendido), ['21:00', '00:30']);
        assert.equal(terminaAlDiaSiguiente(extendido), true);
        assert.equal(fechaDeFin('2026-11-29', extendido), '2026-11-30');

        const acortado = ajustarDuracion(h('21:00', '01:00'), -3 * 60) as Horario;
        assert.deepEqual(horas(acortado), ['21:00', '22:00']);
        assert.equal(terminaAlDiaSiguiente(acortado), false);
        assert.equal(fechaDeFin('2026-11-29', acortado), '2026-11-29');
    });

    it('la duración cambia exactamente lo que dice cada botón, y extender y quitar se anulan', () => {
        const base = h('21:00', '01:00');
        for (const minutos of [...AJUSTES_MINUTOS, ...AJUSTES_HORAS]) {
            const extendido = ajustarDuracion(base, minutos) as Horario;
            assert.equal(duracion(extendido), 240 + minutos, `+${minutos}`);
            assert.deepEqual(ajustarDuracion(extendido, -minutos), base, `±${minutos}`);
        }
    });

    it('quitar no deja la duración en cero ni negativa', () => {
        assert.equal(ajustarDuracion(h('21:00', '01:00'), -4 * 60), null); // quedaría en 0
        assert.equal(ajustarDuracion(h('21:00', '01:00'), -5 * 60), null); // quedaría negativa
        assert.equal(ajustarDuracion(h('21:00', '21:05'), -5), null);
        assert.equal(duracion(ajustarDuracion(h('21:00', '21:10'), -5) as Horario), 5);
    });

    it('extender no pasa de 23 h 59 min (la hora de fin no puede volver a la de inicio)', () => {
        const casiUnDia = { inicio: m('21:00'), fin: m('20:55') }; // 23 h 55 min
        assert.equal(duracion(casiUnDia), 1435);
        assert.equal(ajustarDuracion(casiUnDia, 5), null);
        assert.equal(ajustarDuracion(h('21:00', '17:00'), 5 * 60), null); // 20 h + 5 h
        assert.equal(duracion(ajustarDuracion(h('21:00', '17:00'), 3 * 60) as Horario), 23 * 60);
        assert.equal(formatearDuracion(DURACION_MAXIMA), '23 h 59 min');
    });

    it('sin hora de finalización, extender cuenta desde el inicio; sin inicio no se puede ajustar', () => {
        assert.deepEqual(horas(ajustarDuracion(h('21:00', null), 4 * 60)), ['21:00', '01:00']);
        assert.equal(ajustarDuracion(h('21:00', null), -60), null);
        assert.equal(ajustarDuracion(h(null, '01:00'), 60), null);
    });
});

describe('cambiar la hora de inicio o de finalización', () => {
    it('cambiar el inicio conserva la duración: el fin se mueve con él', () => {
        assert.deepEqual(horas(cambiarInicio(h('21:00', '01:00'), m('22:30'))), ['22:30', '02:30']);
        assert.deepEqual(horas(cambiarInicio(h('21:00', '01:00'), m('08:00'))), ['08:00', '12:00']);
    });

    it('sin duración válida, cambiar el inicio no inventa una hora de finalización', () => {
        assert.deepEqual(horas(cambiarInicio(h('21:00', null), m('20:00'))), ['20:00', null]);
        assert.deepEqual(horas(cambiarInicio(h('21:00', '21:00'), m('20:00'))), ['20:00', '21:00']);
        assert.deepEqual(horas(cambiarInicio(h(null, '01:00'), m('21:00'))), ['21:00', '01:00']);
    });

    it('elegir un fin menor que el inicio lo pasa al día siguiente', () => {
        const horario = cambiarFin(h('21:00', '23:00'), m('02:15'));
        assert.equal(duracion(horario), 315);
        assert.equal(fechaDeFin('2026-11-29', horario), '2026-11-30');
        assert.equal(formatearDuracion(315), '5 h 15 min');
    });
});

/** Horario de cada actividad, escrito como se lee: por({ carga: ['08:00', '14:00'] }, base). */
const por = (cambios: Partial<Record<'carga' | 'organizacion' | 'desmonte', [string | null, string | null]>>, base: Horario): HorariosPorActividad => {
    const horarios = mismoParaTodas(base);
    for (const [etapa, [inicio, fin]] of Object.entries(cambios) as [keyof HorariosPorActividad, [string | null, string | null]][]) {
        horarios[etapa] = h(inicio, fin);
    }
    return horarios;
};

describe('horario de cada actividad', () => {
    it('las pestañas van en el orden del diseño: Carga, Desmonte y Organización', () => {
        assert.deepEqual(ORDEN_ACTIVIDADES, ['carga', 'desmonte', 'organizacion']);
    });

    it('el mismo horario para las tres actividades son copias: cambiar una no cambia las otras', () => {
        const horarios = mismoParaTodas(h('21:00', '01:00'));
        horarios.carga.fin = m('02:00');
        assert.deepEqual(horas(horarios.desmonte), ['21:00', '01:00']);
        assert.deepEqual(horas(horarios.organizacion), ['21:00', '01:00']);
    });

    it('una actividad está asignada con inicio y finalización distintos, aunque pase la medianoche', () => {
        assert.equal(horarioRegistrado(h('21:00', '01:00')), true);
        assert.equal(estadoDeActividad(h('08:08', '14:12')), 'asignado');
        for (const incompleto of [h('21:00', null), h(null, '01:00'), h(null, null), h('21:00', '21:00')]) {
            assert.equal(estadoDeActividad(incompleto), 'sin-asignar', JSON.stringify(incompleto));
        }
    });

    it('el contador cuenta solo las actividades con horario completo', () => {
        assert.equal(contarAsignadas(mismoParaTodas(h('21:00', '01:00'))), 3);
        assert.equal(contarAsignadas(mismoParaTodas(h('21:00', null))), 0);
        assert.equal(contarAsignadas(por({ carga: ['08:08', '14:12'] }, h('21:00', null))), 1);
        assert.equal(contarAsignadas(por({ desmonte: [null, '17:30'] }, h('21:00', '01:00'))), 2);
    });

    it('las actividades con cambios se listan en el orden de la pestaña y se nombran juntas', () => {
        const base = mismoParaTodas(h('21:00', '01:00'));
        const editado = por({ organizacion: ['20:00', '00:00'], carga: ['08:00', '12:00'] }, h('21:00', '01:00'));
        assert.deepEqual(actividadesDistintas(editado, base), ['carga', 'organizacion']);
        assert.deepEqual(actividadesDistintas(base, base), []);
        assert.equal(nombresDeActividades(['organizacion', 'carga']), 'Carga y Organización');
        assert.equal(nombresDeActividades(['organizacion', 'desmonte', 'carga']), 'Carga, Desmonte y Organización');
    });

    it('"Actualizar horario" pide lo que falta, junto a la hora que corresponde', () => {
        assert.deepEqual(problemaDelHorario(h(null, '01:00')), { campo: 'inicio', mensaje: 'Elige la hora de inicio.' });
        assert.deepEqual(problemaDelHorario(h('21:00', null)), { campo: 'fin', mensaje: 'Elige la hora de finalización.' });
        assert.deepEqual(problemaDelHorario(h('21:00', '21:00')), { campo: 'fin', mensaje: 'Debe ser distinta de la hora de inicio.' });
        assert.equal(problemaDelHorario(h('21:00', '01:00')), null);
    });
});

describe('"Guardar y continuar": qué se puede guardar', () => {
    const guardado = h('21:00', '01:00');

    it('con las tres actividades iguales y la hora de inicio del evento, guarda la nueva hora de finalización', () => {
        assert.deepEqual(evaluarGuardado(mismoParaTodas(h('21:00', '02:00')), guardado, []), { estado: 'listo', horaFin: '02:00' });
        assert.deepEqual(evaluarGuardado(mismoParaTodas(guardado), guardado, []), { estado: 'sin-cambios' });
    });

    it('un evento sin hora de finalización guardada recibe la primera', () => {
        assert.deepEqual(evaluarGuardado(mismoParaTodas(h('21:00', '01:00')), h('21:00', null), []), { estado: 'listo', horaFin: '01:00' });
        // Sin tocar nada, las tres siguen como el evento (sin asignar): no hay nada que guardar.
        assert.deepEqual(evaluarGuardado(mismoParaTodas(h('21:00', null)), h('21:00', null), []), { estado: 'sin-cambios' });
    });

    it('horarios distintos por actividad, alguna sin asignar u otra hora de inicio quedan como borrador', () => {
        assert.deepEqual(
            evaluarGuardado(por({ carga: ['08:08', '14:12'] }, guardado), guardado, []),
            { estado: 'borrador', mensaje: MENSAJE_HORARIOS_DISTINTOS }
        );
        assert.deepEqual(
            evaluarGuardado(por({ carga: ['21:00', '02:00'] }, h('21:00', null)), h('21:00', null), []),
            { estado: 'borrador', mensaje: mensajeSinAsignar(['desmonte', 'organizacion']) }
        );
        assert.match(mensajeSinAsignar(['desmonte', 'organizacion']), /^Desmonte y Organización siguen sin asignar/);
        assert.match(mensajeSinAsignar(['organizacion']), /^Organización sigue sin asignar/);
        assert.deepEqual(
            evaluarGuardado(mismoParaTodas(h('20:00', '00:00')), guardado, []),
            { estado: 'borrador', mensaje: mensajeOtroInicio(m('21:00')) }
        );
        assert.match(mensajeOtroInicio(m('21:00')), /\(9:00 p\. m\.\)/);
        assert.deepEqual(
            evaluarGuardado(mismoParaTodas(h('21:00', '02:00')), h(null, null), []),
            { estado: 'borrador', mensaje: MENSAJE_EVENTO_SIN_INICIO }
        );
    });

    it('con cambios sin aplicar no guarda nada y dice en qué actividades están', () => {
        const resultado = evaluarGuardado(mismoParaTodas(h('21:00', '02:00')), guardado, ['organizacion', 'carga']);
        assert.deepEqual(resultado, { estado: 'invalido', mensaje: mensajeSinAplicar(['carga', 'organizacion']) });
        assert.match(mensajeSinAplicar(['carga', 'organizacion']), /en Carga y Organización: pulsa «Actualizar horario»/);
    });
});

describe('formatos de la pantalla', () => {
    it('duración en palabras', () => {
        assert.equal(formatearDuracion(60), '1 hora');
        assert.equal(formatearDuracion(45), '45 minutos');
        assert.equal(formatearDuracion(1), '1 minuto');
        assert.equal(formatearDuracion(270), '4 h 30 min');
        assert.equal(formatearDuracion(duracion(h('08:08', '14:12')) as number), '6 h 4 min');
    });

    it('fecha sin día de la semana y texto de los botones de ajuste', () => {
        assert.equal(formatearFechaMedia('2026-11-29'), '29 nov. 2026');
        assert.equal(formatearFechaMedia('2027-01-01'), '1 ene. 2027');
        assert.equal(formatearFechaMedia('2026-09-05'), '5 sept. 2026');
        assert.deepEqual([...AJUSTES_MINUTOS].map(etiquetaAjuste), ['5 min', '10 min', '15 min', '30 min', '45 min']);
        assert.deepEqual(AJUSTES_HORAS.map(etiquetaAjuste), ['1 h', '2 h', '3 h', '4 h', '5 h']);
    });
});

describe('borrador del horario (almacenamiento del navegador)', () => {
    function almacenEnMemoria(): Almacen & { datos: Map<string, string> } {
        const datos = new Map<string, string>();
        return {
            datos,
            getItem: (k) => datos.get(k) ?? null,
            setItem: (k, v) => void datos.set(k, v),
            removeItem: (k) => void datos.delete(k)
        };
    }
    const clave = 'planet.horarioBorrador.7';
    const borrador: BorradorHorario = {
        fecha: '2026-11-29',
        horarios: { carga: h('08:08', '14:12'), organizacion: h('21:00', '01:00'), desmonte: h('01:00', null) },
        guardadoEn: '2026-11-16T15:30:00.000Z'
    };

    it('guarda y recupera el horario de cada actividad, por evento', () => {
        const almacen = almacenEnMemoria();
        assert.equal(guardarBorradorHorario(7, borrador, almacen), true);
        assert.deepEqual(leerBorradorHorario(7, '2026-11-29', almacen), borrador);
        assert.equal(leerBorradorHorario(8, '2026-11-29', almacen), null);
        borrarBorradorHorario(7, almacen);
        assert.equal(leerBorradorHorario(7, '2026-11-29', almacen), null);
    });

    it('lee el formato anterior (un horario para los tipos elegidos) como ese horario en cada uno', () => {
        const almacen = almacenEnMemoria();
        almacen.datos.set(clave, JSON.stringify({ fecha: '2026-11-29', inicio: m('21:00'), fin: m('01:30'), etapas: ['carga', 'desmonte'], guardadoEn: borrador.guardadoEn }));
        assert.deepEqual(leerBorradorHorario(7, '2026-11-29', almacen), {
            fecha: '2026-11-29',
            horarios: { carga: h('21:00', '01:30'), desmonte: h('21:00', '01:30') },
            guardadoEn: borrador.guardadoEn
        });
    });

    it('descarta el borrador si el evento cambió de fecha', () => {
        const almacen = almacenEnMemoria();
        guardarBorradorHorario(7, borrador, almacen);
        assert.equal(leerBorradorHorario(7, '2026-11-30', almacen), null);
    });

    it('ignora borradores dañados o con datos que no son de un horario', () => {
        const almacen = almacenEnMemoria();
        const anterior = { fecha: '2026-11-29', inicio: m('21:00'), fin: m('01:30'), etapas: ['carga'], guardadoEn: borrador.guardadoEn };
        const casos: unknown[] = [
            '{no es json',
            JSON.stringify(null),
            JSON.stringify([]),
            JSON.stringify({ ...borrador, guardadoEn: undefined }),
            JSON.stringify({ ...borrador, horarios: null }),
            JSON.stringify({ ...borrador, horarios: [h('21:00', '01:00')] }),
            JSON.stringify({ ...borrador, horarios: { montaje: h('21:00', '01:00') } }),
            JSON.stringify({ ...borrador, horarios: { carga: { inicio: 1440, fin: null } } }),
            JSON.stringify({ ...borrador, horarios: { carga: { inicio: 12.5, fin: null } } }),
            JSON.stringify({ ...borrador, horarios: { carga: { inicio: m('21:00') } } }),
            JSON.stringify({ ...anterior, inicio: 1440 }),
            JSON.stringify({ ...anterior, fin: -1 }),
            JSON.stringify({ ...anterior, etapas: ['montaje'] }),
            JSON.stringify({ ...anterior, etapas: ['carga', 'carga'] }),
            JSON.stringify({ ...anterior, etapas: 'carga' })
        ];
        for (const crudo of casos) {
            almacen.datos.set(clave, crudo as string);
            assert.equal(leerBorradorHorario(7, '2026-11-29', almacen), null, String(crudo));
        }
    });

    it('sin almacenamiento disponible (bloqueado o lleno) avisa que no se guardó', () => {
        const lleno: Almacen = {
            getItem: () => null,
            setItem: () => {
                throw new Error('QuotaExceededError');
            },
            removeItem: () => undefined
        };
        assert.equal(guardarBorradorHorario(7, borrador, lleno), false);
        assert.equal(guardarBorradorHorario(7, borrador, null), false);
        assert.equal(leerBorradorHorario(7, '2026-11-29', null), null);
        assert.doesNotThrow(() => borrarBorradorHorario(7, null));
    });
});
