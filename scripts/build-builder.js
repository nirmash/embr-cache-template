const { cpSync, existsSync, mkdirSync, realpathSync } = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const source = path.resolve(__dirname, '..');
const destination = process.env.DESTINATION_DIR;
if (!destination) throw new Error('DESTINATION_DIR is required for a Builder build');

mkdirSync(destination, { recursive: true });
const target = realpathSync(destination);
if (target === path.parse(target).root || target === source || source.startsWith(target + path.sep)) {
  throw new Error('DESTINATION_DIR must not be the source directory or its ancestor');
}
for (const name of ['dist', 'server', 'scripts', 'package.json', 'package-lock.json']) {
  if (!existsSync(path.join(source, name))) throw new Error(`Missing build input: ${name}`);
  cpSync(path.join(source, name), path.join(target, name), { recursive: true });
}
execFileSync('npm', ['ci', '--omit=dev'], { cwd: target, stdio: 'inherit' });
