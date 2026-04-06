import React, { useState, useMemo, useEffect, useRef } from 'react'
import useAuthLoader  from '../../hooks/useAuthLoader';
import { Lock, Upload, FileText, Check, X, KeyRound, Eye, EyeOff } from 'lucide-react';
import { resetpwdStyles as styles } from '../../../styles/tailwindClasses';
import RuleItem from '../../shared/RuleItem';
import { FaArrowLeft } from "react-icons/fa";
import ModalContainer from '../../shared/ModalContainer';
import Toast from '../../shared/Toast';
import axiosInstance from '../../../utils/axiosInstance';
import { isSecurityBlockError } from '../../../utils/securityBlock';
import { extractKeyAndSecurityFromCertificate } from '../../../utils/recoveryKeyExtraction';
import { generateRandomSalt } from '../../../utils/megaHelpers/saltGenerator';
import { deriveMasterKey } from '../../../utils/megaHelpers/genMasterKey';


function ResetPassword({ email, otp, onNext, onResetSuccess }) {
  const [formData , setFormData] = useState({
    newPassword:"",
    confirmPassword:""
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [confirmPasswordStatus, setConfirmPasswordStatus] = useState({
    checking: false,
    matches: null,
    message: ''
  });
  const [confirmPasswordDebounceTimer, setConfirmPasswordDebounceTimer] = useState(null);
  const [passwordHistoryTimer, setPasswordHistoryTimer] = useState(null);
  const [recoveryFile, setRecoveryFile] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [toast, setToast] = useState(null);
  const [passwordHistoryMessage, setPasswordHistoryMessage] = useState(null);
  const loader = useAuthLoader();

  const handleRecoveryFile = (file) => {
    if (file) setRecoveryFile(file);
  };

  const onRecoveryDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    handleRecoveryFile(e.dataTransfer.files[0]);
  };

  // Clear messages when component mounts
  useEffect(() => {
    setError("");
    setSuccess("");
  }, []);

  // Handle confirm password match check (same as Register)
  const handleConfirmPasswordCheck = (newPassword, confirmPassword) => {
    if (!confirmPassword || confirmPassword.trim() === '') {
      setConfirmPasswordStatus({ checking: false, matches: null, message: '' });
      return;
    }
    if (!newPassword || newPassword.trim() === '') {
      setConfirmPasswordStatus({
        checking: false,
        matches: null,
        message: 'Enter password first'
      });
      return;
    }
    if (newPassword === confirmPassword) {
      setConfirmPasswordStatus({
        checking: false,
        matches: true,
        message: 'Passwords match ✓'
      });
    } else {
      setConfirmPasswordStatus({
        checking: false,
        matches: false,
        message: 'Passwords do not match'
      });
    }
  };

  // Cleanup debounce timers on unmount
  useEffect(() => {
    return () => {
      if (confirmPasswordDebounceTimer) clearTimeout(confirmPasswordDebounceTimer);
      if (passwordHistoryTimer) clearTimeout(passwordHistoryTimer);
    };
  }, [confirmPasswordDebounceTimer, passwordHistoryTimer]);

  // Check if new password was previously used (debounced)
  const checkPasswordHistoryApi = async (userEmail, newPwd) => {
    if (!userEmail || !newPwd || newPwd.length < 8) {
      setPasswordHistoryMessage(null);
      return;
    }
    try {
      const res = await axiosInstance.post("/users/checkPasswordHistory", {
        email: userEmail,
        newPassword: newPwd,
      });
      if (res.data?.isPreviouslyUsed && res.data?.message) {
        setPasswordHistoryMessage(res.data.message);
      } else {
        setPasswordHistoryMessage(null);
      }
    } catch (err) {
      if (!isSecurityBlockError(err)) setPasswordHistoryMessage(null);
    }
  };

  const handleChange = (e) =>{
    setToast(null);
    const { name, value } = e.target;
    setFormData((prevData)=>({
        ...prevData,
        [name]: value
    }));
    setError("");
    if (name === 'newPassword') setPasswordHistoryMessage(null);

    // Confirm password match check with debounce (same as Register)
    const DEBOUNCE_MS = 300;
    if (name === 'confirmPassword') {
      if (confirmPasswordDebounceTimer) {
        clearTimeout(confirmPasswordDebounceTimer);
      }
      const timer = setTimeout(() => {
        handleConfirmPasswordCheck(formData.newPassword, value);
      }, DEBOUNCE_MS);
      setConfirmPasswordDebounceTimer(timer);
    }
    if (name === 'newPassword' && formData.confirmPassword) {
      if (confirmPasswordDebounceTimer) {
        clearTimeout(confirmPasswordDebounceTimer);
      }
      const timer = setTimeout(() => {
        handleConfirmPasswordCheck(value, formData.confirmPassword);
      }, DEBOUNCE_MS);
      setConfirmPasswordDebounceTimer(timer);
    }

    // Password history check (debounced) when user types new password
    if (name === 'newPassword' && value.length >= 8 && email) {
      if (passwordHistoryTimer) clearTimeout(passwordHistoryTimer);
      const timer = setTimeout(() => checkPasswordHistoryApi(email, value), 500);
      setPasswordHistoryTimer(timer);
    }
  };

  const passwordRules = useMemo(() => {
    const password = formData.newPassword;
    return {
      minLength: password.length >= 8,
      hasUpperCase: /[A-Z]/.test(password),
      hasLowerCase: /[a-z]/.test(password),
      hasNumber: /[0-9]/.test(password),
      hasSpecialChar: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password),
    };
  }, [formData.newPassword]);

  const isPasswordValid = Object.values(passwordRules).every(Boolean);

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError("");
    setSuccess("");

    if (!formData.newPassword || !formData.confirmPassword) {
      setToast({ message: "All fields are required", type: "error" });
      return;
    }

    if (!isPasswordValid) {
      setToast({ message: "Password does not meet all requirements", type: "error" });
      return;
    }

    if (formData.newPassword !== formData.confirmPassword) {
      setToast({ message: "Passwords do not match", type: "error" });
      return;
    }
    // Basic Validations
  if (!recoveryFile) {
    setToast({ message: "Recovery key is required. Please upload your recovery key certificate.", type: "error" });
    return;
  }
    if (!otp) {
      setToast({ message: "OTP is missing. Please verify OTP again.", type: "error" });
      return;
    }
    
    try {
      loader.start();

      const { rawKeyBytes, fileSecurity } = await extractKeyAndSecurityFromCertificate(recoveryFile);
      const newSalt = generateRandomSalt();
      const newMasterKey = await deriveMasterKey(formData.newPassword, newSalt);

      const keyToWrap = await window.crypto.subtle.importKey(
        "raw",
        rawKeyBytes,
        { name: "AES-GCM", length: 256 },
        true,
        ["encrypt", "decrypt", "wrapKey", "unwrapKey"]
      );

      const newVaultIv = window.crypto.getRandomValues(new Uint8Array(12));
      const wrappedVaultBuffer = await window.crypto.subtle.wrapKey(
        "raw",
        keyToWrap,
        newMasterKey,
        { name: "AES-GCM", iv: newVaultIv }
      );

      const res = await axios.post(`${getApiBaseURL()}/users/resetPassword`, {
        email,
        otp,
        password: formData.newPassword,
        recoveryFileSecurity: {
          salt: fileSecurity.salt,
          recoveryVault: fileSecurity.recoveryVault,
          vaultIv: fileSecurity.vaultIv,
        },
        security: {
          salt: Array.from(newSalt),
          recoveryVault: Array.from(new Uint8Array(wrappedVaultBuffer)),
          vaultIv: Array.from(newVaultIv)
        }
      });

      if (res.status === 200) {
        setToast({ message: "Password reset and vault re-keyed successfully!", type: "success" });
        setTimeout(() => {
          loader.stop();
          if (onResetSuccess) {
            onResetSuccess({
              email,
              rawKey: Array.from(rawKeyBytes),
              security: {
                salt: Array.from(newSalt),
                recoveryVault: Array.from(new Uint8Array(wrappedVaultBuffer)),
                vaultIv: Array.from(newVaultIv)
              }
            });
          } else {
            onNext();
          }
        }, 1500);
      }
    } catch (err) {
      console.error("Reset password error:", err);
      loader.stop();
      if (isSecurityBlockError(err)) return;
      setToast({
        message: err.response?.data?.message || "Reset failed. Verify your recovery certificate.",
        type: "error",
      });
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
    <ModalContainer 
      maxWidth="xl" 
      padding="md" 
      loader={loader}
      showCloseButton={false}
      onClose={() => window.location.hash = ""}
    >
      <div className="px-3">
      <button
        className="flex items-center justify-center gap-2 cursor-pointer mb-4"
        onClick={() => window.location.hash = "#verify-identity"}
      >
        <FaArrowLeft className="text-gray-300" />
        <span className="text-gray-300 text-[18px]">Back to OTP verification</span>
      </button>
      <div className='relative flex items-center gap-3 mb-4'>
        <Lock className='w-8 h-8 text-cyan-400'/>
        <h2 className='text-[25px] font-medium text-white'>New Password</h2>
      </div>
      <p className='text-[18px] text-slate-400 mb-1'>Create a strong password for your account</p>
      <hr className='border-gray-400 my-2 mb-4'/>
      
      <label className={styles.labelBase}>New password</label>
      <div className='relative mb-2'>
        <Lock className='absolute left-3 top-7 text-slate-400'/>
        <input 
          className={styles.inputField} 
          name="newPassword"
          placeholder='Enter new password' 
          value={formData.newPassword}
          onChange={handleChange} 
          type={showPassword ? "text" : "password"}
        />
        <button
          className="absolute right-3 top-5 translate-y-2 text-slate-400 cursor-pointer mr-2"
          onClick={() => setShowPassword(!showPassword)}  type="button" 
        >
         {showPassword?<Eye/>:<EyeOff/>}
        </button>
      </div>
      {passwordHistoryMessage && (
        <p className="text-sm mt-1 ml-1 text-red-400">{passwordHistoryMessage}</p>
      )}

      <label className={styles.labelBase}>Confirm password</label>
      <div className='relative mb-2'>
        <Lock className='absolute left-3 top-7 text-slate-400'/>
        <input 
          className={`${styles.inputField} ${
            confirmPasswordStatus.matches === false
              ? 'border-red-400 focus:border-red-400 focus:ring-red-400'
              : confirmPasswordStatus.matches === true
              ? 'border-green-400 focus:border-green-400 focus:ring-green-400'
              : ''
          }`}
          name="confirmPassword"
          placeholder='Confirm new password' 
          value={formData.confirmPassword}
          onChange={handleChange}
          type={showConfirmPassword ? "text" : "password"}
        />
        <button
          className="absolute right-3 top-5 translate-y-2 text-slate-400 cursor-pointer mr-2"
          onClick={() => setShowConfirmPassword(!showConfirmPassword)}  type="button" 
        >
         {showConfirmPassword?<Eye/>:<EyeOff/>}
        </button>
      </div>
      {formData.confirmPassword && confirmPasswordStatus.message && (
        <p className={`text-sm mt-1 ml-1 ${
          confirmPasswordStatus.matches === true
            ? 'text-green-400'
            : confirmPasswordStatus.matches === false
            ? 'text-red-400'
            : 'text-slate-400'
        }`}>
          {confirmPasswordStatus.message}
        </p>
      )}

      {/* Recovery Key File Upload */}
      <label className="flex items-center gap-1.5 text-[19px] font-semibold text-white mb-3 mt-4">
        <KeyRound className="w-7 h-7 text-cyan-400" strokeWidth={2.5} />
        Recovery Key File
        {/* <span className="text-slate-500 font-normal text-[11px]">(optional)</span> */}
      </label>
      {!recoveryFile ? (
        <div
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onRecoveryDrop}
          className={`flex items-center gap-2.5 rounded-lg px-5 py-3 cursor-pointer transition-all mb-3 border-[1.5px] hover:border-cyan-400/30  hover:bg-slate-900/60 border-dashed ${
            dragOver
              ? 'border-cyan-400 bg-slate-900 backdrop-blur-sm'
              : 'border-cyan-400/30 bg-slate-900 backdrop-blur-sm'
          }`}
        >
          <div className="rounded-lg p-1.5 mr-3 bg-cyan-500/20 text-cyan-400 flex-shrink-0">
            <Upload className="w-6 h-6" />
          </div>
          <div>
            <div className="text-lg text-slate-100 font-medium">Upload recovery key</div>
            <div className="text-[12px] text-slate-500 mt-0.5">Drag & drop or click to upload .txt</div>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".key,.pem,.txt"
            className="hidden"
            onChange={(e) => handleRecoveryFile(e.target.files?.[0])}
          />
        </div>
      ) : (
        <div className="flex items-center justify-between rounded-lg px-4 py-4 border border-cyan-400/40 bg-cyan-500/5 mb-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="rounded-md p-2 bg-cyan-500/20 text-cyan-400 flex-shrink-0">
              <FileText className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="text-[15px] text-slate-300 font-medium truncate max-w-[300px]">{recoveryFile.name}</div>
              <div className="text-[11px] text-slate-500">{(recoveryFile.size / 1024).toFixed(1)} KB</div>
            </div>
          </div>
          <div className="flex items-center gap-3 flex-shrink-0">
            <div className="rounded-full p-1 bg-green-500/20 text-green-400">
              <Check className="w-4 h-4" strokeWidth={3} />
            </div>
            <button
              type="button"
              onClick={() => setRecoveryFile(null)}
              className="text-slate-500 hover:text-slate-400 p-0.5 flex"
              aria-label="Remove file"
            >
              <X className="w-4 h-4" strokeWidth={2.5} />
            </button>
          </div>
        </div>
      )}

      {/* Password Rules - Always Visible */}
      <div className='p-3 mb-2 mt-3 bg-slate-700/30 rounded-md border border-slate-400/50'>
        <p className='text-slate-400 text-[18px] font-medium mb-2'>Password must contain:</p>
        <div className='grid grid-cols-2 gap-x-6 gap-y-2'>
          <div className='min-w-0'>
            <RuleItem
              fullfilled={passwordRules.minLength}
              text="At least 8 characters"
            />
          </div>
          <div className='min-w-0'>
            <RuleItem
              fullfilled={passwordRules.hasUpperCase}
              text="One uppercase letter (A-Z)"
            />
          </div>
          <div className='min-w-0'>
            <RuleItem
              fullfilled={passwordRules.hasLowerCase}
              text="One lowercase letter (a-z)"
            />
          </div>
          <div className='min-w-0'>
            <RuleItem
              fullfilled={passwordRules.hasNumber}
              text="One number (0-9)"
            />
          </div>
          <div className='col-span-2 min-w-0'>
            <RuleItem
              fullfilled={passwordRules.hasSpecialChar}
              text="One special character (!@#$%^&*)"
            />
          </div>
        </div>
      </div>
      {error && (
        <div className="w-full bg-red-500/10 border border-red-500/50 p-3 mb-2 mt-2 flex gap-2 items-center rounded-md">
          <p className="text-red-400 text-md">{error}</p>
        </div>
      )}
      {success && (
        <div className="w-full bg-green-500/10 border border-green-500/50 p-3 mb-2 flex gap-2 items-center rounded-md">
          <p className="text-green-400 text-sm">{success}</p>
        </div>
      )}
      <button 
        className='w-full h-12 rounded-md bg-linear-to-r from-blue-500 via-cyan-500 to-blue-500 mt-3 mb-1 text-white font-semibold text-[20px] p-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'
        onClick={handleResetPassword}
        disabled={loader.isLoading || !isPasswordValid || (formData.confirmPassword && confirmPasswordStatus.matches === false)}
      >
        Reset Password
      </button>
      </div>
    </ModalContainer>
    </>
  )
}

export default ResetPassword;
