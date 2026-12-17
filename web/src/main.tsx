import { createRoot } from 'react-dom/client';
import App from './App';
import { TitleBar } from './TitleBar';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <>
    <TitleBar />
    <App />
  </>,
);
