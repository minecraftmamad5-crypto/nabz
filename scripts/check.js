'use strict';
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const match = html.match(/<script>([\\s\\S]*?)<\\/script>/i);
if (!match) {
  console.error('Could not find the inline application script in index.html');
  process.exit(1);
}

try {
  // Compile without executing browser-dependent code.
  new Function(match[1]);
  console.log('Frontend JavaScript syntax: OK');
} catch (error) {
  console.error('Frontend JavaScript syntax error:', error.message);
  process.exit(1);
}
