import { createRoot } from 'react-dom/client';
import App from './App';
import { TitleBar } from './TitleBar';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <TitleBar />
    <App />
  </ErrorBoundary>,
);
