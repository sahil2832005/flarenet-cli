import fs from 'fs';

fs.mkdirSync('/tmp/test-app', { recursive: true });

fs.writeFileSync('/tmp/test-app/package.json', JSON.stringify({
  name: 'test-app',
  version: '1.0.0',
  dependencies: { express: '^4.18.0' }
}, null, 2));

fs.writeFileSync('/tmp/test-app/server.js', [
  'const express = require("express");',
  'const app = express();',
  'const PORT = 3000;',                                  // new: const PORT pattern
  'const DB_PASSWORD = "super-secret-db-pass123";',     // new: generic secret name
  'const SECRET_KEY = "sk-prod-abc123supersecret";',    // new: generic secret name
  'app.set("port", 8080);',                             // new: app.set pattern
  'app.listen(PORT);',
].join('\n'));

console.log('Test project created at /tmp/test-app');
