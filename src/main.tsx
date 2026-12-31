import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import App from './App';
import { installFx } from './lib/fx';
import './index.css';

const disposeFx = installFx();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposeFx();
  });
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
