import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { fileURLToPath } from 'node:url';

/**
 * App de custos da colheita (fretes): site separado do Silagem MS, publicado no Firebase Hosting
 * (https://silagem-ms.web.app). Usa o mesmo projeto Firebase e o código de cálculo de ../src.
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../public', import.meta.url)),
  base: '/',
  server: { port: 5190, strictPort: true, fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
  plugins: [basicSsl(), react()],
  build: { outDir: 'dist', emptyOutDir: true },
});
