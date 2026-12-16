import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App.tsx';
import { applyTheme, watchSystemTheme } from './lib/theme.ts';
import './styles/theme.css';
import './styles/board.css';
import './styles/admin.css';
import './styles/brands.css';
import './styles/home.css';

applyTheme();
watchSystemTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
