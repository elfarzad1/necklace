import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { TrackingLab } from './components/TrackingLab';
import './index.css';

createRoot(document.getElementById('root')!).render(
  new URLSearchParams(window.location.search).get('lab') === '1' ? <TrackingLab /> : <App />
);
