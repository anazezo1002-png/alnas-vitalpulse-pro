/** Application entry point for VitalPulse Pro. */
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ClinicalErrorBoundary } from './components/ClinicalErrorBoundary';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ClinicalErrorBoundary>
      <App />
    </ClinicalErrorBoundary>
  </React.StrictMode>
);
