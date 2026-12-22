import { createRoot } from 'react-dom/client';
import './formGuard';
import { App } from './App';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(<App />);
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => {});
