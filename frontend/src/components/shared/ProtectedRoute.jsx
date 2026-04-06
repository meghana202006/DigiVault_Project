import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import axiosInstance from '../../utils/axiosInstance';
import { handleWaf403IfAny } from '../../utils/securityBlock';

function ProtectedRoute({ children }) {
  const [isAuthenticated, setIsAuthenticated] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const checkAuth = async () => {
      const accessToken = localStorage.getItem('accessToken');
      
      if (!accessToken) {
        setIsAuthenticated(false);
        setIsLoading(false);
        return;
      }

      // Optionally verify token with backend
      // For now, just check if token exists
      // You can add token validation here if needed
      try {
        // You can verify token with backend endpoint if needed
        setIsAuthenticated(true);
      } catch (error) {
        // Token invalid, try to refresh
        try {
          const refreshRes = await axiosInstance.post('/users/refreshToken', {});
          
          if (refreshRes.data.token) {
            localStorage.setItem('accessToken', refreshRes.data.token);
            setIsAuthenticated(true);
          } else {
            setIsAuthenticated(false);
            localStorage.removeItem('accessToken');
          }
        } catch (refreshError) {
          if (handleWaf403IfAny(refreshError)) {
            setIsAuthenticated(!!localStorage.getItem('accessToken'));
          } else {
            setIsAuthenticated(false);
            localStorage.removeItem('accessToken');
          }
        }
      } finally {
        setIsLoading(false);
      }
    };

    checkAuth();
  }, []);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="w-8 h-8 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!isAuthenticated) {
    // No access token or invalid — show 401 Unauthorized page
    return <Navigate to="/401" replace />;
  }

  return children;
}

export default ProtectedRoute;



