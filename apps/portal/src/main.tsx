import '@zaidentia/ui/styles.css';
import { initLocale } from '@zaidentia/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import * as portalEn from './i18n/en';
import { applyTheme } from './theme';

initLocale(portalEn);
applyTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
