// Panel de la administradora (Maritza): exige sesión de ese rol, arma el menú lateral y, sin recargarlo,
// muestra a su lado el inicio o la página elegida (dentro de un marco). Ver shared/panelMarco.ts.

import './style.css';
import './shared/panelRail.css';
import { exigirSesion } from './shared/api';
import { initPanelLayout } from './shared/layout';
import { dentroDelMarco } from './shared/marco';
import { montarMarco } from './shared/panelMarco';

document.addEventListener('DOMContentLoaded', async () => {
    // Si se cargó dentro del propio marco, el panel de afuera se encarga: aquí no se hace nada.
    if (dentroDelMarco) return;
    const sesion = await exigirSesion('administrador');
    initPanelLayout(sesion);
    montarMarco('administrador');
});
