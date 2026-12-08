import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { isDemo, installDemoUi } from '../../shared/demo/client.js';

installDemoUi();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (!isDemo && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/tablet/sw.js', { scope: '/tablet/' })
      .catch(() => {});
  });
}
