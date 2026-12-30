const crypto = require('node:crypto');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');

/** Returns a clean record, or null when the input is not a valid gift. */
function cleanGift(body, id) {
  const b = body || {};
  const text = (v, max) => typeof v === 'string' && v.length <= max;
  const valid =
    /^[\w-]{1,64}$/.test(id) &&
    text(b.name, 200) && b.name.trim() !== '' &&
    Number.isSafeInteger(b.amount) && b.amount > 0 &&
    ['usd', 'khr'].includes(b.currency) &&
    ['cash', 'bank'].includes(b.method) &&
    ['groom', 'bride'].includes(b.side) &&
    text(b.note, 500) &&
    text(b.time, 40) && !Number.isNaN(Date.parse(b.time));
  if (!valid) return null;
  const { name, amount, currency, method, side, note, time } = b;
  return { id, name, amount, currency, method, side, note, time };
}

const COLUMNS = 'id, name, amount, currency, method, side, note, time';

/** Opens (or creates) the database file. Every write is flushed to disk. */
function openDatabase(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS gifts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, amount INTEGER NOT NULL,
      currency TEXT NOT NULL, method TEXT NOT NULL, side TEXT NOT NULL,
      note TEXT NOT NULL, time TEXT NOT NULL, deletedAt TEXT
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  return db;
}

function createApp({ db, passcode, webDir }) {
  // Adding an existing id overwrites it (and un-deletes it, for restore).
  const upsert = db.prepare(`
    INSERT OR REPLACE INTO gifts (${COLUMNS}, deletedAt)
    VALUES (:id, :name, :amount, :currency, :method, :side, :note, :time, NULL)`);
  const edit = db.prepare(`
    UPDATE gifts SET name = :name, amount = :amount, currency = :currency,
      method = :method, side = :side, note = :note, time = :time
    WHERE id = :id AND deletedAt IS NULL`);
  const list = db.prepare(`SELECT ${COLUMNS} FROM gifts WHERE deletedAt IS NULL ORDER BY time`);
  const remove = db.prepare('UPDATE gifts SET deletedAt = ? WHERE id = ?');
  const getTitle = db.prepare("SELECT value FROM settings WHERE key = 'title'");
  const setTitle = db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('title', ?)");

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const hash = (s) => crypto.createHash('sha256').update(s).digest();
  const expected = hash(passcode);
  
  // Lets `flutter run` on this laptop call the API.
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || '')) {
      res.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE',
        'Access-Control-Allow-Headers': 'content-type,x-passcode',
      });
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    next();
  });
  const api = express.Router();
  api.use((req, res, next) => {
    let given = '';
    try {
      given = decodeURIComponent(req.get('x-passcode') || '');
    } catch {
      // A badly encoded header is just a wrong passcode.
    }
    if (crypto.timingSafeEqual(hash(given), expected)) return next();
    res.status(401).json({ error: 'wrong passcode' });
  });

  api.get('/state', (req, res) => {
    const title = getTitle.get();
    res.set('Cache-Control', 'no-store');
    res.json({ gifts: list.all(), title: title ? title.value : null });
  });

  // Add. Sending the same id twice stores one record, so a retry is safe.
  api.post('/gifts', (req, res) => {
    const gift = cleanGift(req.body, req.body && req.body.id);
    if (!gift) return res.status(400).json({ error: 'invalid gift' });
    upsert.run(gift);
    res.json(gift);
  });

  // Edit. Never brings back a record that another device deleted.
  api.put('/gifts/:id', (req, res) => {
    const gift = cleanGift(req.body, req.params.id);
    if (!gift) return res.status(400).json({ error: 'invalid gift' });
    if (!edit.run(gift).changes) return res.status(404).json({ error: 'not found' });
    res.json(gift);
  });

  // Delete only marks the record, so a mistake can be recovered from the database.
  api.delete('/gifts/:id', (req, res) => {
    remove.run(new Date().toISOString(), req.params.id);
    res.json({ ok: true });
  });

  // Restore a backup: adds and overwrites, never removes other records.
  api.post('/restore', (req, res) => {
    const valid = Array.isArray(req.body) && req.body.every((g) => g && cleanGift(g, g.id));
    if (!valid) return res.status(400).json({ error: 'invalid backup' });
    const backup = req.body.map((g) => cleanGift(g, g.id));
    // All or nothing.
    db.exec('BEGIN');
    try {
      for (const gift of backup) upsert.run(gift);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    res.json({ count: backup.length });
  });

  api.put('/title', (req, res) => {
    const value = req.body && req.body.title;
    if (typeof value !== 'string' || !value.trim() || value.length > 200) {
      return res.status(400).json({ error: 'invalid title' });
    }
    setTitle.run(value);
    res.json({ ok: true });
  });

  app.use('/api', api);
  app.use(express.static(webDir || path.join(__dirname, '..', 'build', 'web')));
  app.use((err, req, res, next) => {
    console.error(err.message);
    res.status(err.status || 500).json({ error: 'server error' });
  });
  return app;
}

module.exports = { createApp, openDatabase };
