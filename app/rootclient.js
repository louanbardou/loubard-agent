// Dialogue avec le service root (voir root/business-root.js).
const http = require('http');
const SOCK = process.env.ROOT_SOCK || '/run/businessagent-root/sock';
function call(path, body, signal) {
  return new Promise(resolve => {
    const data = JSON.stringify(body);
    const req = http.request({ socketPath: SOCK, path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }, signal }, res => {
      let raw = ''; res.on('data', c => raw += c); res.on('end', () => { try { resolve({ status: res.statusCode, ...JSON.parse(raw) }); } catch (_) { resolve({ status: 502, error: 'réponse illisible' }); } });
    });
    req.on('error', () => resolve({ status: 503, error: 'service root indisponible' })); req.end(data);
  });
}
module.exports = {
  set: (scope, on) => call('/set', { scope, on }),
  isOn: async scope => (await call('/status', { scope })).on === true,
  run: (scope, command, as, signal) => call('/run', { scope, command, as }, signal), // as : 'root' (case cochée) ou 'user' (bizagent)
};
