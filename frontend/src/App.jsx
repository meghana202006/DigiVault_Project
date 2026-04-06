import { useState, useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import router from './components/Routes/Router.jsx';
import {
  DIGIVAULT_SECURITY_ALERT_DISMISSED,
  SECURITY_BLOCK_USER_MESSAGE,
} from './utils/securityBlock';

/** Top banner when WAF / easy-waf blocks a request (see axiosInstance). */
function SecurityBlockBanner() {
  const [message, setMessage] = useState(null);
  const [title, setTitle] = useState(null);

  useEffect(() => {
    const onBlocked = (e) => {
      setTitle(e.detail?.title || 'DigiVault — security alert');
      setMessage(e.detail?.message || SECURITY_BLOCK_USER_MESSAGE);
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        window.scrollTo(0, 0);
      }
    };
    window.addEventListener('digivault:security-blocked', onBlocked);
    return () => window.removeEventListener('digivault:security-blocked', onBlocked);
  }, []);

  if (!message) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 99999,
        background: 'linear-gradient(90deg, #7f1d1d, #991b1b)',
        color: '#fff',
        padding: '14px 16px',
        textAlign: 'center',
        boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
        fontSize: '0.95rem',
        lineHeight: 1.45,
      }}
    >
      <div style={{ fontWeight: 700, fontSize: '1rem', marginBottom: 6, letterSpacing: '0.02em' }}>
        {title || 'DigiVault — security alert'}
      </div>
      <span style={{ marginRight: 12, display: 'inline-block', maxWidth: 'min(920px, 100%)' }}>{message}</span>
      <button
        type="button"
        onClick={() => {
          setMessage(null);
          setTitle(null);
          window.dispatchEvent(new CustomEvent(DIGIVAULT_SECURITY_ALERT_DISMISSED));
        }}
        style={{
          background: 'rgba(255,255,255,0.15)',
          border: '1px solid rgba(255,255,255,0.6)',
          color: '#fff',
          cursor: 'pointer',
          borderRadius: 6,
          padding: '6px 14px',
          fontSize: '0.85rem',
        }}
      >
        Dismiss
      </button>
    </div>
  );
}

function App() {
  return (
    <>
      <SecurityBlockBanner />
      <RouterProvider router={router} />
    </>
  );
}

export default App
