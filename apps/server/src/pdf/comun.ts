// Piezas comunes de los PDF del servidor (cotización, lista de carga y contrato): el documento en
// memoria y, para la cotización y la lista de carga, el encabezado de cada página y el salto de página.

import PDFDocument from 'pdfkit';
import path from 'path';
import fs from 'fs';
import { CARPETA_ASSETS } from '../rutas';

/** Logo de la empresa que llevan los encabezados. */
export const RUTA_LOGO = path.join(CARPETA_ASSETS, 'logo.png');

/**
 * Crea un PDF A4 en memoria con el margen indicado, deja que `dibujar` lo llene y lo devuelve como
 * Buffer para enviarlo como respuesta o adjunto.
 */
export function generarPdf(margen: number, dibujar: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        try {
            const doc = new PDFDocument({ margin: margen, size: 'A4', bufferPages: true });
            const buffers: Buffer[] = [];
            doc.on('data', buffers.push.bind(buffers));
            doc.on('end', () => resolve(Buffer.concat(buffers)));

            dibujar(doc);

            doc.end();
        } catch (err) {
            reject(err);
        }
    });
}

/**
 * Hojas de la cotización y de la lista de carga: margen de 40, el encabezado (franja naranja, logo,
 * nombre, subtítulo y referencia) que se repite en cada página y el salto de página.
 */
export function prepararHojas(doc: PDFKit.PDFDocument, subtitulo: string, referencia: string) {
    const tieneLogo = fs.existsSync(RUTA_LOGO);
    const ANCHO = doc.page.width;
    const MARGEN = 40;
    const LIMITE_INFERIOR = doc.page.height - 60;

    // Franja naranja, logo y referencia; se repite en cada página.
    function encabezado() {
        doc.rect(0, 0, ANCHO, 6).fill('#f97316');

        let textX = MARGEN;
        if (tieneLogo) {
            doc.image(RUTA_LOGO, MARGEN, 18, { width: 38 });
            textX = MARGEN + 48;
        }

        doc.fillColor('#0f172a').fontSize(15).font('Helvetica-Bold').text('PLANET PRODUCCIONES', textX, 18);
        doc.fontSize(8).font('Helvetica').fillColor('#64748b').text(subtitulo, textX, 36);

        doc.fontSize(9).font('Helvetica-Bold').fillColor('#ea580c')
            .text(`Ref: ${referencia}`, 0, 20, { align: 'right', width: ANCHO - MARGEN });

        doc.moveTo(MARGEN, 64).lineTo(ANCHO - MARGEN, 64).strokeColor('#cbd5e1').lineWidth(0.8).stroke();
    }

    // Si lo que sigue no cabe en la página, abre una nueva (con su encabezado) y devuelve dónde seguir.
    function asegurarEspacio(alturaNecesaria: number, yActual: number): number {
        if (yActual + alturaNecesaria > LIMITE_INFERIOR) {
            doc.addPage();
            encabezado();
            return 80;
        }
        return yActual;
    }

    return { ANCHO, MARGEN, encabezado, asegurarEspacio };
}
