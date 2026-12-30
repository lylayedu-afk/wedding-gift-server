// Tests the API against a real SQLite file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp, openDatabase } = require('./app');

test('API: passcode, add, retry, edit, delete, restore', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gift-'));
  const file = path.join(dir, 'test.db');
  const db = openDatabase(file);
  const server = createApp({ db, passcode: 'លេខ123456' }).listen(0);
  t.after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const call = (method, url, body, passcode = 'លេខ123456') =>
    fetch(`http://127.0.0.1:${server.address().port}/api${url}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-passcode': encodeURIComponent(passcode) },
      body: body && JSON.stringify(body),
    });
  const gift = {
    id: '1', name: 'សុខ ដារា', amount: 5000, currency: 'usd',
    method: 'cash', side: 'bride', note: '', time: '2027-01-01T10:00:00.000',
  };
  const list = async () => (await (await call('GET', '/state')).json()).gifts;

  assert.equal((await call('GET', '/state', undefined, 'wrong')).status, 401);
  assert.equal((await call('POST', '/gifts', { ...gift, amount: -1 })).status, 400);
  await call('POST', '/gifts', gift);
  await call('POST', '/gifts', gift);
  assert.deepEqual(await list(), [gift]);
  await call('PUT', '/gifts/1', { ...gift, amount: 6000 });
  assert.equal((await list())[0].amount, 6000);
  await call('DELETE', '/gifts/1');
  assert.deepEqual(await list(), []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gifts').get().n, 1);
  assert.equal((await call('PUT', '/gifts/1', gift)).status, 404);
  await call('POST', '/restore', [gift]);
  assert.equal((await list()).length, 1);
  await call('PUT', '/title', { title: 'ដារា & ស្រីមុំ' });
  assert.equal((await (await call('GET', '/state')).json()).title, 'ដារា & ស្រីមុំ');

  // Data is still there after closing and reopening the file.
  db.close();
  const again = openDatabase(file);
  assert.equal(again.prepare('SELECT name FROM gifts').get().name, gift.name);
  again.close();
});
