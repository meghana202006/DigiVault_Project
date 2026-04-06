import axios from 'axios';
import {
  enrichSecurityBlockError,
  handleWaf403IfAny,
  isDigiVaultSecurityAlert,
  notifySecurityBlockOnce,
} from './securityBlock';

// Use same-origin /api in browser so Vite proxy (dev) or same host (prod) is used.
// This avoids cross-origin issues and ensures the refresh token cookie is sent.
export const getApiBaseURL = () => {
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/api`;
  }
  return 'http://localhost:5000/api';
};

const axiosInstance = axios.create({
  baseURL: getApiBaseURL(),
  withCredentials: true,
  timeout: 60000
});

// Flag to prevent multiple simultaneous refresh requests
let isRefreshing = false;
let failedQueue = [];
let refreshSubscribers = [];

function subscribeTokenRefresh(cb) {
  refreshSubscribers.push(cb);
}

function onRefreshed(token) {
  refreshSubscribers.forEach((cb) => cb(token));
  refreshSubscribers = [];
}

function onRefreshFailed(err) {
  refreshSubscribers.forEach((cb) => {
    try { cb(null, err); } catch (_) {}
  });
  refreshSubscribers = [];
}

/** Decode JWT payload and check exp (no extra dependency). */
function checkIsExpired(token) {
  if (!token || typeof token !== 'string') return true;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    const exp = payload.exp;
    if (exp == null) return false;
    return Date.now() >= exp * 1000;
  } catch {
    return true;
  }
}

async function refreshTokenApiCall() {
  const refreshURL = `${getApiBaseURL()}/users/refreshToken`;
  const res = await axios.post(refreshURL, {}, { withCredentials: true, timeout: 10000 });
  if (res.data?.token) return res.data.token;
  throw new Error('No token in refresh response');
}

const processQueue = (error, token = null) => {
  failedQueue.forEach(prom => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  
  failedQueue = [];
};

/**
 * 401 on these routes means "wrong credentials / no session" — not "access JWT expired".
 * Never call refresh here or users see "Refresh token not found" on failed login.
 */
/** Path only (no query), works for relative URLs and absolute merged URLs from axios. */
function getRequestPathname(config) {
  if (!config?.url) return '';
  let path = String(config.url).split('?')[0];
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      /* keep path */
    }
  }
  return path;
}

function shouldSkipTokenRefresh(config) {
  const path = getRequestPathname(config);
  if (!path) return false;
  const skip = [
    '/users/login',
    '/users/register',
    '/users/verifyOTP',
    '/users/verifyForgotPasswordOTP',
    '/users/resendOTP',
    '/users/refreshToken',
    '/users/checkUsername',
    '/users/checkEmail',
    '/users/checkPasswordHistory',
    '/users/resetPassword',
  ];
  return skip.some((p) => path === p || path.endsWith(p));
}

/**
 * Pre-auth routes must not send a stored access token: backend may treat a valid Bearer as
 * already authenticated during login / OTP verification.
 */
function shouldOmitAuthHeader(config) {
  const path = getRequestPathname(config);
  if (!path) return false;
  const noBearer = [
    '/users/login',
    '/users/register',
    '/users/verifyOTP',
    '/users/verifyForgotPasswordOTP',
    '/users/resendOTP',
    '/users/forgotPassword',
  ];
  return noBearer.some((p) => path === p || path.endsWith(p));
}

// Request interceptor - add token to requests
axiosInstance.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('accessToken');
    if (token && !shouldOmitAuthHeader(config)) {
      config.headers.Authorization = `Bearer ${token}`;
    } else if (shouldOmitAuthHeader(config)) {
      delete config.headers.Authorization;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response interceptor - handle token refresh on 401
axiosInstance.interceptors.response.use(
  (response) => {
    return response;
  },
  async (error) => {
    const originalRequest = error.config;

    // WAF 403, rate limit 429 (DoS / brute-force), account lock 423 — red banner; no token refresh
    if (isDigiVaultSecurityAlert(error)) {
      enrichSecurityBlockError(error);
      notifySecurityBlockOnce(error);
      return Promise.reject(error);
    }

    // Only 401 triggers refresh. A 403 from the app API is "forbidden", not "try refresh".
    // WAF 403 is handled above; JSON 403 from routes should not clear session or hit refresh.
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !shouldSkipTokenRefresh(originalRequest)
    ) {
      if (isRefreshing) {
        // If already refreshing, queue this request
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            if (token) originalRequest.headers.Authorization = `Bearer ${token}`;
            return axiosInstance(originalRequest);
          })
          .catch(err => {
            return Promise.reject(err);
          });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        // Try to refresh the token (use plain axios to avoid interceptor loop)
        // Use same-origin URL so proxy sends the request and cookie is included
        const refreshURL = `${getApiBaseURL()}/users/refreshToken`;
        const refreshResponse = await axios.post(
          refreshURL,
          {},
          { 
            withCredentials: true,
            timeout: 10000 // 10 second timeout for refresh
          }
        );

        if (refreshResponse.data.token) {
          localStorage.setItem('accessToken', refreshResponse.data.token);
          originalRequest.headers.Authorization = `Bearer ${refreshResponse.data.token}`;
          processQueue(null, refreshResponse.data.token);
          onRefreshed(refreshResponse.data.token); // notify ensureValidToken() waiters
          return axiosInstance(originalRequest);
        } else {
          throw new Error('No token in refresh response');
        }
      } catch (refreshError) {
        processQueue(refreshError, null);
        onRefreshFailed(refreshError);
        // WAF block is not invalid credentials — keep session, don’t force login
        if (handleWaf403IfAny(refreshError)) {
          return Promise.reject(refreshError);
        }
        localStorage.removeItem('accessToken');

        if (window.location.pathname !== '/login') {
          window.location.href = '/login';
        }

        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    // For other errors, just reject
    return Promise.reject(error);
  }
);

/**
 * Ensures the access token is valid (refreshes if expired) before making fetch() calls
 * that use Bearer token. Uses a singleton gate so concurrent callers share one refresh.
 */
export async function ensureValidToken() {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('accessToken') : null;

  if (!checkIsExpired(token)) return token ?? null;

  if (isRefreshing) {
    return new Promise((resolve, reject) => {
      subscribeTokenRefresh((newToken, err) => {
        if (err) reject(err);
        else resolve(newToken);
      });
    });
  }

  isRefreshing = true;
  try {
    const newToken = await refreshTokenApiCall();
    if (typeof localStorage !== 'undefined') localStorage.setItem('accessToken', newToken);
    isRefreshing = false;
    onRefreshed(newToken);
    processQueue(null, newToken); // notify any axios requests that queued during refresh
    return newToken;
  } catch (err) {
    handleWaf403IfAny(err);
    isRefreshing = false;
    onRefreshFailed(err);
    processQueue(err, null);
    throw err;
  }
}

export default axiosInstance;

