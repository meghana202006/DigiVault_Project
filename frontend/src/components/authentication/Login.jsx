import React, { useEffect, useState } from "react";
import { loginStyles as styles } from "../../styles/tailwindClasses";
import Navbar from "../shared/Navbar";
import useAuthLoader from "../hooks/useAuthLoader";
import {useNavigate} from "react-router-dom";
import { deriveMasterKey } from "../../utils/megaHelpers/deriveMasterKey";
import { useGmailValidation } from "../hooks/useEmailVaildation";
import { storeRecoveryKey } from "../../utils/megaHelpers/dbStorage";
import {
  Mail,
  Lock,
  ShieldCheck,
  ArrowLeftCircle,
  AlertCircle,
  Eye,
  EyeOff,
  CheckCircle,
} from "lucide-react";
import { useHashRoute } from "../hooks/useHashRoute";

import { FaArrowRight } from "react-icons/fa";
import axiosInstance from "../../utils/axiosInstance";
import {
  DIGIVAULT_SECURITY_ALERT_DISMISSED,
  isSecurityBlockError,
} from "../../utils/securityBlock";
import Toast from "../shared/Toast";



// import VerifyOtp from "./VerifyOtp";
function Login({ onLoginSuccess }) {
  const [formData, setFormData] = useState({
    email: "",
    password: "",
  });
  const loader = useAuthLoader();
 
  const [showPassword, setShowPassword] = useState(false);
  const [error , setError] = useState('');
  const [toast, setToast] = useState(null);
  //const [emailError, setEmailError] = useState('');
  //const [isEmailValid, setIsEmailValid] = useState(false);
  const navigate = useNavigate();
  const { isValid: isEmailValid, error: emailError } = useGmailValidation(formData.email);

  useEffect(() => {
    const onSecurityDismiss = () => {
      setFormData({ email: "", password: "" });
      setToast(null);
      setError("");
      setShowPassword(false);
    };
    window.addEventListener(DIGIVAULT_SECURITY_ALERT_DISMISSED, onSecurityDismiss);
    return () =>
      window.removeEventListener(DIGIVAULT_SECURITY_ALERT_DISMISSED, onSecurityDismiss);
  }, []);

const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prevData) => ({
      ...prevData, // keep existing values
      [name]: value, // update only the changed field
    }));
    setError("");
    
    
  };

  const clearFormData = () => {
    setFormData({
      email: "",
      password: "",
    });
    
    setToast(null);
  };

  const handleResetPassword = () => {
    clearFormData();
    window.location.hash = "#forgot-password";
  };

  const handleSignUp = () => {
    clearFormData();
    navigate("/register");
  };

 

  const onSubmit = async (e) => {
    if (e) e.preventDefault();

    if(loader.isLoading) return;
    if (!formData.email || !formData.password) {
      setToast({ message: "Please fill all fields", type: "error" });
      return;
    }
    
   
  // Final check before submission
    if (!isEmailValid || !formData.password) {
      setToast({ message: "Please fix the errors before continuing", type: "error" });
      return;
    }
    try {
      loader.start();
      const res = await axiosInstance.post("/users/login", formData);

      if (res.status === 200) {
        // CASE 1: OTP is NOT required (Direct Login)
        if (res.data.requireOTP === false) {
          
          // 1. Validation: Ensure security data exists
          const security = res.data.security;
          if (!security || !security.salt || !security.recoveryVault || !security.vaultIv) {
            throw new Error("Missing security vault data from server.");
          }

          if (res.data.token) {
            localStorage.setItem('accessToken', res.data.token);
          }

          try {
            // 2. Derive Master Key
            const saltBuffer = new Uint8Array(security.salt);
            const masterKey = await deriveMasterKey(formData.password, saltBuffer);

            // 3. UNWRAP the Recovery Key (Verification Handshake)
            const recoveryKey = await window.crypto.subtle.unwrapKey(
              "raw",
              new Uint8Array(security.recoveryVault),
              masterKey,
              { name: "AES-GCM", iv: new Uint8Array(security.vaultIv) },
              { name: "AES-GCM" },
              true, // extractable: required to export raw key for new recovery certificate after password change
              ["encrypt", "decrypt", "wrapKey", "unwrapKey"]
            );

           // 4. SECURELY STORE the key in IndexedDB
           try {
              await storeRecoveryKey(recoveryKey);
            console.log("Recovery key stored successfully");
          } catch (storeError) {
            console.error('Error storing recovery key:', storeError);
            setToast({ message: "Failed to store recovery key. Vault may not be accessible.", type: "error" });
          }
            console.log("Vault Unlocked Successfully");
            
            setToast({ message: "Login successful! Vault Unlocked.", type: "success" });
            
            setTimeout(() => {
              navigate('/vault', { replace: true });
            }, 1000);

          } catch (cryptoError) {
            console.error('Crypto error:', cryptoError);
            setToast({ message: "Decryption failed. Please check your password.", type: "error" });
          }

        } else {
          // CASE 2: OTP IS required
          loader.stop();
          setTimeout(() => {
            onLoginSuccess({ email: formData.email, password: formData.password });
          }, 20);
        }
      } else {
        setToast({ message: "Invalid Credentials", type: "error" });
      }
    } catch (err) {
      console.error(err);
      if (isSecurityBlockError(err)) {
        return;
      }
      setToast({
        message: err.response?.data?.message || "Login failed. Please try again.",
        type: "error",
      });
    } finally {
      loader.stop();
    }
  };
  
  return (
    <>
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
      <div className="flex flex-col items-center justify-center">
        <div
          className={`w-150 relative bg-slate-700/10 backdrop-blur-md rounded-md p-12 shadow-2xl border border-slate-400 overflow-hidden mb-20 mt-20`}
        >
          {loader.isLoading && (
            <div
              className="absolute top-0 left-0 w-full h-1.5 bg-linear-to-r from-blue-500 via-cyan-400 to-blue-500 transition: width 0.4s ease-out z-50"
              style={{ width: `${loader.progress}%` }}
            />
          )}

          <h2 className="text-[35px] font-medium mb-3 text-white">
            Welcome Back
          </h2>
          <p className="text-gray-400 mb-3 text-[18px]">
            Sign in to securely access your DigiVault account
          </p>
          <hr className="border-gray-400 my-4" />
          <form onSubmit={onSubmit} className="mt-3">
            <label for="usr" className={styles.labelBase}>
              Email Id
            </label>
            <div className="relative mb-8">
              <Mail className={`absolute left-3 top-7 ${
                emailError ? 'text-red-400' : isEmailValid ? 'text-green-400' : 'text-slate-400'
              }`} />
              <input
                id="usr"
                name="email"
                type="email"
                placeholder="Enter email id"
                className={`${styles.inputField} ${
                  emailError 
                    ? 'border-red-400 focus:border-red-400 focus:ring-red-400' 
                    : isEmailValid 
                    ? 'border-green-400 focus:border-green-400 focus:ring-green-400' 
                    : ''
                }`}
                onChange={handleChange}
                value={formData.email}
              ></input>
              {formData.email && (
                <div className="absolute right-3 top-7">
                  {emailError ? (
                    <AlertCircle className="w-5 h-5 text-red-400" />
                  ) : isEmailValid ? (
                    <CheckCircle className="w-5 h-5 text-green-400" />
                  ) : null}
                </div>
              )}
              {emailError && (
                <p className="text-red-400 text-sm mt-1 ml-1">{emailError}</p>
              )}
            </div>
            <label for="pwd" className={styles.labelBase}>
              Password
            </label>
            <div className="relative mb-10">
              <Lock className="absolute left-3 top-7 text-slate-400" />
              <input
                id="pwd"
                name="password"
                placeholder="Enter password"
                className={styles.inputField}
                onChange={handleChange}
                value={formData.password}
                type={showPassword ? "text" : "password"}
                
              ></input>
              <button
                className="absolute top-7.5 right-6 text-slate-400 cursor-pointer"
                onClick={() => setShowPassword(!showPassword)}
                type="button"
              >
                {showPassword ? <Eye /> : <EyeOff />}
              </button>
            </div>
            {error && (
              <div className="w-full h-14 bg-red-500/10 border border-red-500/50 rounded-md p-4 mt-6 flex gap-2 items-center">
                <AlertCircle className="text-red-400" />
                <p className="text-red-400">{error}</p>
              </div>
            )}
            <button
              disabled={loader.isLoading || !isEmailValid || !formData.password}
              type="submit"
              className={`w-full h-14 flex items-center justify-center gap-2 text-white mb-4 rounded-md p-2 mt-10 text-[17px] shadow-2xl mx-auto group bg-linear-to-r from-blue-500 via-cyan-500 to-blue-500 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer`}
             
            >
              <span className="font-semibold text-[18px]">
                Continue to Verification
              </span>
              <FaArrowRight className="transition-transform duration-300 ease-out group-hover:translate-x-2 group-active:translate-x-3" />
            </button>
            {loader.isLoading && (
              <div className="mt-4 flex mx-auto">
                <p className="text-slate-200 text-[20px] font-semibold block mx-auto">
                  Authenticating
                  <span className="text-white font-bold text-[18px] inline-block w-10 text-left">
                    {loader.dots}
                  </span>
                </p>
              </div>
            )}
            <div className="flex justify-center mx-auto gap-2 mt-8">
              <p className="text-slate-300 text-[18px]">
                Forgot your password?
              </p>
              <button
                type='button'
                className="text-cyan-500 font-semibold text-[18px] cursor-pointer hover:text-cyan-300"
                onClick={handleResetPassword}
              >
                Reset here
              </button>
            </div>
            <div className="flex justify-center mx-auto gap-2 mt-5">
              <p className="text-slate-300 text-[18px]">
                Don't have an account?
              </p>
              <button
                type='button'
                className="text-cyan-500 font-semibold text-[18px] cursor-pointer hover:text-cyan-300"
                onClick={handleSignUp}
              >
                Sign up here
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}

export default Login;
