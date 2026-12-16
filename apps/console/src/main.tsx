import './index.css';
import { initLocale } from '@zaidentia/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { TooltipProvider } from './components/ui/misc';
import * as consoleEn from './i18n/en';
import { ThemeProvider } from './lib/theme';

initLocale(consoleEn);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <TooltipProvider>
        <App />
      </TooltipProvider>
    </ThemeProvider>
  </StrictMode>,
);
