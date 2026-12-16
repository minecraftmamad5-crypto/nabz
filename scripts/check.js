'use strict';
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('<script>');
const end = html.lastIndexOf('</script>');
if (start < 0 || end <= start) {
  console.error('Could not find the inline application script in index.html');
  process.exit(1);
}

try {
  // Compile without executing browser-dependent code.
  new Function(html.slice(start + '<script>'.length, end));
  console.log('Frontend JavaScript syntax: OK');
} catch (error) {
  console.error('Frontend JavaScript syntax error:', error.message);
  process.exit(1);
}
