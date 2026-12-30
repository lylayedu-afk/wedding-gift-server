const path = require('node:path');
const { createApp, openDatabase } = require('./app');

const {
  DB_FILE = path.join(__dirname, 'wedding.db'),
  APP_PASSCODE,
  HOST = '127.0.0.1',
  PORT = '8080',
} = process.env;

if (!APP_PASSCODE || APP_PASSCODE.length < 6) {
  console.error('Set APP_PASSCODE (6 characters or more) in server/.env');
  process.exit(1);
}

createApp({ db: openDatabase(DB_FILE), passcode: APP_PASSCODE })
  .listen(Number(PORT), HOST, () => {
    console.log(`Gift book running on http://${HOST}:${PORT}`);
  });
