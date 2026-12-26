import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/react/styles.css';
import './demo.css';
import { App } from './App.js';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Missing #root element');

createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
