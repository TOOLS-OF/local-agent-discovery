// Finds the sqlite3 program in PATH without starting anything. Asking a shell
// would, on Windows, first run whatever the current folder has by that name.
const fs = require('fs');
const path = require('path');

module.exports = function findSqlite(env = process.env) {
  const key = Object.keys(env).find((one) => one.toUpperCase() === 'PATH');
  const file = process.platform === 'win32' ? 'sqlite3.exe' : 'sqlite3';
  for (const folder of ((key && env[key]) || '').split(path.delimiter)) {
    const full = path.join(folder.replace(/^"|"$/g, ''), file);
    if (!path.isAbsolute(full)) continue;
    try {
      fs.accessSync(full, fs.constants.X_OK);
      if (fs.statSync(full).isFile()) return full;
    } catch (e) { /* not here */ }
  }
  return null;
};
