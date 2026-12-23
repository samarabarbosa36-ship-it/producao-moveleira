import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './auth';
import App from './App';
import UploadBar from './UploadBar';
import './styles.css';
import './easy.css';
import './phone.css';
import { startPhone } from './phone';

startPhone();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
        <UploadBar />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
