// Panel del jefe de logística (Andrés): el mismo diseño del de la administradora —menú lateral fijo y,
// a su lado, el inicio o la página elegida dentro de un marco—, con sus secciones (eventos con los
// equipos a cargar e inventario). Ver shared/panelMarco.ts.

import './style.css';
import './shared/panelRail.css';
import { exigirSesion } from './shared/api';
import { initPanelLayout } from './shared/layout';
import { dentroDelMarco } from './shared/marco';
import { montarMarco } from './shared/panelMarco';

document.addEventListener('DOMContentLoaded', async () => {
    // Si se cargó dentro del propio marco, el panel de afuera se encarga: aquí no se hace nada.
    if (dentroDelMarco) return;
    const sesion = await exigirSesion('jefe_logistica');
    initPanelLayout(sesion);
    montarMarco('jefe_logistica');
});
