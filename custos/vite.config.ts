import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { fileURLToPath } from 'node:url';

/**
 * App de custos da colheita (fretes): site separado do Silagem MS, publicado no Firebase Hosting
 * (https://silagem-ms.web.app). Usa o mesmo projeto Firebase e o código de cálculo de ../src.
 */
// Também vai para o GitHub Pages, em /materia-seca-FVP/custos/ (o workflow define VITE_BASE_CUSTOS e CUSTOS_SAIDA):
// algumas redes bloqueiam o endereço do Firebase Hosting.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: fileURLToPath(new URL('../public', import.meta.url)),
  base: process.env.VITE_BASE_CUSTOS ?? '/',
  server: { port: 5190, strictPort: true, fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] } },
  plugins: [basicSsl(), react()],
  build: { outDir: process.env.CUSTOS_SAIDA ?? 'dist', emptyOutDir: true },
});
