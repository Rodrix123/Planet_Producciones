// Prefijos automáticos (-webkit-, etc.) para que los estilos se vean igual en Safari (iPhone/iPad/Mac),
// Samsung Internet, Firefox y navegadores de hace algunos años. Los navegadores que se cubren están en
// "browserslist" de package.json.
module.exports = {
    plugins: {
        autoprefixer: {}
    }
};
