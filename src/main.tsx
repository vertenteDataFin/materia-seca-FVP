import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { recarregarVersaoNova } from './carregarModulo';
import { ativarDicasRecolhiveis } from './dicas';
import './styles.css';

registerSW({ immediate: true });
ativarDicasRecolhiveis();

// No celular o app abre no Mapa (o Painel fica no Mais); no computador, no Painel.
if (window.matchMedia('(max-width: 700px)').matches && (location.hash === '' || location.hash === '#/')) location.replace('#/mapa');

// Parte do app de uma versão antiga que não existe mais no site (o app foi atualizado): recarrega na versão nova.
window.addEventListener('vite:preloadError', (e) => {
  if (recarregarVersaoNova()) e.preventDefault();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
