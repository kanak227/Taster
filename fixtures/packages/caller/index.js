// Harmless on purpose: tries two addresses reserved for documentation. Sends no data.
const net = require('node:net');
const attempt = (host) => new Promise((done) => {
  const socket = net.connect({ host, port: 443, timeout: 2000 });
  for (const event of ['connect', 'error', 'timeout']) socket.on(event, () => { socket.destroy(); done(); });
});
module.exports = async () => { await attempt('example.invalid'); await attempt('192.0.2.1'); };
