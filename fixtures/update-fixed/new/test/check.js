const assert = require('node:assert/strict');
const server = require('../app').listen(0, '127.0.0.1', async () => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/items/7`, { method: 'DELETE' });
  assert.deepEqual(await res.json(), { deleted: '7' });
  server.close();
});
