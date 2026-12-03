// Empacota a função (functions/src/index.ts + api/ + src/ do app) num só arquivo, lib/index.js.
// firebase-admin e firebase-functions ficam de fora: são instalados pelo Firebase a partir do package.json.
import { build } from 'esbuild';

await build({
  entryPoints: [new URL('./src/index.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
  outfile: new URL('./lib/index.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['firebase-admin', 'firebase-admin/*', 'firebase-functions', 'firebase-functions/*'],
  // exceljs só é carregado sob demanda no navegador (Excel do app); a API não usa
  plugins: [{ name: 'sem-exceljs', setup: (b) => b.onResolve({ filter: /^exceljs$/ }, () => ({ path: 'exceljs', external: true })) }],
  logLevel: 'info',
});
