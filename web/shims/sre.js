// The speech rules come with the page rather than from a CDN.
globalThis.SREfeature = { custom: (locale) => fetch(`${globalThis.rhapsodeHome}rules/${locale}.json`).then((r) => r.text()) };
module.exports = require('../../node_modules/speech-rule-engine/js/common/system.js');
