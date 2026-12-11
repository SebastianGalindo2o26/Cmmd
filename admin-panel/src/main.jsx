import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { initTheme } from '../../shared/theme.js';
import { installDemoUi } from '../../shared/demo/client.js';

initTheme();
installDemoUi();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
