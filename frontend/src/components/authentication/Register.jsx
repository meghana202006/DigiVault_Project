import React, { useMemo, useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { generateRandomSalt } from "../../utils/megaHelpers/saltGenerator";
import { deriveMasterKey } from "../../utils/megaHelpers/genMasterKey";
import { useHashRoute } from "../hooks/useHashRoute";
import useUsernameAvailability from "../hooks/useUsernameAvailability";
import useEmailAvailability from "../hooks/useEmailAvailability";

import axiosInstance from "../../utils/axiosInstance";
import { isSecurityBlockError } from "../../utils/securityBlock";

import {
  ShieldCheck,
  UserPlus,
  ArrowLeftCircle,
  User,
  MailIcon,
  Lock,
  AlertCircle,
  Eye,
  EyeOff,
  CheckCircle,
} from "lucide-react";
import { registerStyles as styles } from "../../styles/tailwindClasses";
import RuleItem from "../shared/RuleItem";
import Navbar from "../shared/Navbar";
import Toast from "../shared/Toast";
import RecoveryKeyDownloadModal from "../shared/RecoveryKeyDownloadModal";
import { downloadRecoveryKey } from "../../utils/recoveryKeyDownload";

const strengthLevels = [
  { label: "Too Weak", color: "#ef4444", width: "20%" },
  { label: "Weak", color: "#f97316", width: "40%" },
  { label: "Fair", color: "#eab308", width: "60%" },
  { label: "Strong", color: "#22c55e", width: "80%" },
  { label: "Very Strong", color: "#10b981", width: "100%" },
];

function getStrength(pw) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  return Math.min(score, 4);
}

function Register() {
  const initialState = {
    username: "",
    email: "",
    password: "",
    confirmPassword: "",
    security:{
      salt:null,
      recoveryVault:null,
      vaultIv:null,
    }
    
  };
  const [profileData, setProfileData] = useState(initialState);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [focusPassword, setFocusPassword] = useState(false);
  const navigate = useNavigate();

  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);
  
  // Use custom hooks for username and email availability
  const {
    status: usernameStatus,
    checkUsername,
    checkUsernameImmediate,
    resetStatus: resetUsernameStatus
  } = useUsernameAvailability(500);
  
  const {
    status: emailStatus,
    checkEmail,
    checkEmailImmediate,
    resetStatus: resetEmailStatus
  } = useEmailAvailability(500);
  
  const [confirmPasswordStatus, setConfirmPasswordStatus] = useState({
    checking: false,
    matches: null, // null = not checked, true = matches, false = doesn't match
    message: ''
  });
  const [confirmPasswordDebounceTimer, setConfirmPasswordDebounceTimer] = useState(null);
  
  // Hash routing for recovery key modal
  const { step, navigation, close } = useHashRoute();
  const isRecoveryKeyStep = step === 'recovery-key';
  
  // Recovery key download modal state
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryData, setRecoveryData] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Check for recovery key hash on mount and load data from sessionStorage
  useEffect(() => {
    if (isRecoveryKeyStep) {
      const storedRecoveryData = sessionStorage.getItem('pendingRecoveryKey');
      if (storedRecoveryData) {
        try {
          const parsed = JSON.parse(storedRecoveryData);
          // Only update if recoveryData is null or different
          setRecoveryData(prev => {
            if (!prev || JSON.stringify(prev) !== JSON.stringify(parsed)) {
              return parsed;
            }
            return prev;
          });
          // Only set modal to true if it's not already true
          setShowRecoveryModal(prev => prev || true);
        } catch (error) {
          console.error('Error parsing recovery data:', error);
          // Clear invalid data
          sessionStorage.removeItem('pendingRecoveryKey');
          // Clear hash to close modal (use direct hash change to avoid dependency)
          window.location.hash = '';
        }
      } else {
        // No recovery data found, clear hash to close modal
        window.location.hash = '';
      }
    } else {
      // Only update if modal is currently showing
      setShowRecoveryModal(prev => prev ? false : prev);
    }
    // Only depend on isRecoveryKeyStep - close function is stable and doesn't need to be in deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecoveryKeyStep]);

  // Username and email checks are now handled by custom hooks

  // Handle confirm password match check
  const handleConfirmPasswordCheck = (password, confirmPassword) => {
    if (!confirmPassword || confirmPassword.trim() === '') {
      setConfirmPasswordStatus({ checking: false, matches: null, message: '' });
      return;
    }

    if (!password || password.trim() === '') {
      setConfirmPasswordStatus({ 
        checking: false, 
        matches: null, 
        message: 'Enter password first' 
      });
      return;
    }

    // Check if passwords match
    if (password === confirmPassword) {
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

  const handleChange = (e) => {
    const { name, value } = e.target;
    setError("");
    setToast(null); // Clear toast when user starts typing
    setProfileData((prevData) => ({
      ...prevData,
      [name]: value,
    }));

    // Check username availability with debounce (handled by hook)
    if (name === 'username') {
      checkUsername(value);
    }

    // Check email availability with debounce (handled by hook)
    if (name === 'email') {
      checkEmail(value);
    }

    // Check confirm password match with debounce
    if (name === 'confirmPassword') {
      // Clear previous timer
      if (confirmPasswordDebounceTimer) {
        clearTimeout(confirmPasswordDebounceTimer);
      }

      // Set new timer (wait 300ms after user stops typing)
      const timer = setTimeout(() => {
        handleConfirmPasswordCheck(profileData.password, value);
      }, 300);
      
      setConfirmPasswordDebounceTimer(timer);
    }

    // Also check confirm password when password changes
    if (name === 'password' && profileData.confirmPassword) {
      // Clear previous timer
      if (confirmPasswordDebounceTimer) {
        clearTimeout(confirmPasswordDebounceTimer);
      }

      // Set new timer (wait 300ms after user stops typing)
      const timer = setTimeout(() => {
        handleConfirmPasswordCheck(value, profileData.confirmPassword);
      }, 300);
      
      setConfirmPasswordDebounceTimer(timer);
    }
  };

  const clearFormData = () => {
    setProfileData(initialState);
    setError("");
    setToast(null);
    setFocusPassword(false);
    resetUsernameStatus();
    resetEmailStatus();
  };

  const handleSignIn = () => {
    clearFormData();
    navigate("/login");
  };
  // Cleanup confirm password timer on unmount (username/email timers handled by hooks)
  useEffect(() => {
    return () => {
      if (confirmPasswordDebounceTimer) {
        clearTimeout(confirmPasswordDebounceTimer);
      }
    };
  }, [confirmPasswordDebounceTimer]);

  const passwordRules = useMemo(() => {
    const password = profileData.password;
    return {
      minLength: password.length >= 8,
      hasUpperCase: /[A-Z]/.test(password),
      hasLowerCase: /[a-z]/.test(password),
      hasNumber: /[0-9]/.test(password),
      hasSpecialChar: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password),
    };
  }, [profileData.password]);
  const strength = profileData.password ? getStrength(profileData.password) : -1;
  const strengthInfo = strength >= 0 ? strengthLevels[strength] : null;
  const isPasswordValid = Object.values(passwordRules).every(Boolean);
  const handleFocus = () => {
    setFocusPassword(true);
  };
  
  // Recovery key download handlers
  const handleRecoveryDownload = async () => {
    // Use recoveryData (which we set after a successful registration response)
    const dataToUse = recoveryData;

    if (!dataToUse || !dataToUse.security || !dataToUse.security.rawKey) {
      setToast({ message: "Recovery data is missing. Please try again.", type: "error" });
      return false;
    }

    try {
      // Pass the specific security object that contains the rawKey
      const success = await downloadRecoveryKey(
        dataToUse.security,
        dataToUse.email
      );
      return success;
    } catch (error) {
      console.error('Recovery key download error:', error);
      setToast({ message: "Recovery key download failed.", type: "error" });
      return false;
    }
  };

  const handleRecoveryModalClose = () => {
    setShowRecoveryModal(false);
    // Clear sessionStorage
    sessionStorage.removeItem('pendingRecoveryKey');
    setRecoveryData(null);
    // Clear hash
    close();
    // Navigate to login after modal closes
    setProfileData(initialState);
    setTimeout(() => {
      navigate("/login");
    }, 500);
  };
  
  const validateForm = async (e) => {
    e.preventDefault();
    
    // Trim and check if fields are empty FIRST (before other validations)
    // Use nullish coalescing and ensure we handle undefined/null/empty strings
    const trimmedUsername = String(profileData.username || '').trim();
    const trimmedEmail = String(profileData.email || '').trim();
    const trimmedPassword = String(profileData.password || '').trim();
    const trimmedConfirmPassword = String(profileData.confirmPassword || '').trim();
    
    // Check if any field is empty
    const missingFields = [];
    if (!trimmedUsername) missingFields.push('Username');
    if (!trimmedEmail) missingFields.push('Email');
    if (!trimmedPassword) missingFields.push('Password');
    if (!trimmedConfirmPassword) missingFields.push('Confirm Password');
    
    if (missingFields.length > 0) {
      const errorMessage = missingFields.length === 1 
        ? `${missingFields[0]} is required`
        : `Please fill in: ${missingFields.join(', ')}`;
      
      console.log('Validation failed - Missing fields:', missingFields);
      console.log('Field values:', {
        username: profileData.username || '(empty)',
        email: profileData.email || '(empty)',
        password: profileData.password ? '(has value)' : '(empty)',
        confirmPassword: profileData.confirmPassword ? '(has value)' : '(empty)'
      });
      
      setToast({ 
        message: errorMessage, 
        type: "error" 
      });
      console.log("Here is the error of required fields");
      return;
    }
    
    // Check if username is available
    if (usernameStatus.available === false || usernameStatus.checking) {
      setToast({ 
        message: usernameStatus.checking 
          ? "Please wait while we check username availability" 
          : "Username is already taken. Please choose another one.", 
        type: "error" 
      });
      return;
    }
    
    // If username hasn't been checked yet, check it now
    if (trimmedUsername && usernameStatus.available === null) {
      await checkUsernameImmediate(trimmedUsername);
      // Wait a moment for state to update
      setTimeout(() => {
        if (usernameStatus.available === false) {
          setToast({ 
            message: "Username is already taken. Please choose another one.", 
            type: "error" 
          });
        }
      }, 100);
      return;
    }

    // Check if email is available
    if (emailStatus.available === false || emailStatus.checking) {
      setToast({ 
        message: emailStatus.checking 
          ? "Please wait while we check email availability" 
          : "Email is already registered. Please use another email.", 
        type: "error" 
      });
      return;
    }
    
    // If email hasn't been checked yet, check it now
    if (trimmedEmail && emailStatus.available === null) {
      await checkEmailImmediate(trimmedEmail);
      // Wait a moment for state to update
      setTimeout(() => {
        if (emailStatus.available === false) {
          setToast({ 
            message: "Email is already registered. Please use another email.", 
            type: "error" 
          });
        }
      }, 100);
      return;
    }
    // Check password validity using trimmed password
    const passwordRules = {
      minLength: trimmedPassword.length >= 8,
      hasUpperCase: /[A-Z]/.test(trimmedPassword),
      hasLowerCase: /[a-z]/.test(trimmedPassword),
      hasNumber: /[0-9]/.test(trimmedPassword),
      hasSpecialChar: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(trimmedPassword),
    };
    const isPasswordValidNow = Object.values(passwordRules).every(Boolean);
    
    if (!isPasswordValidNow) {
      setToast({ 
        message: "Password does not meet all requirements", 
        type: "error" 
      });
      return;
    }
    if (trimmedPassword !== trimmedConfirmPassword) {
      setToast({ 
        message: "Passwords do not match", 
        type: "error" 
      });
      return;
    }
    // Setup a salt
    const salt = generateRandomSalt();

    // Derive the master key from password and salt (use trimmed password)
    const masterKey = await deriveMasterKey(trimmedPassword, salt);

    // Create a Recovery Key (256 bits)
    const recoveryKey = await window.crypto.subtle.generateKey({
      name: "AES-GCM",
      length: 256
    },
    true,
    [ "encrypt", "decrypt", "wrapKey", "unwrapKey"]
  );
  const vaultIv = window.crypto.getRandomValues(new Uint8Array(12));
  
  // Wrap the recovery key with the master key (encrypt it)
  const wrappedRecoveryKey = await window.crypto.subtle.wrapKey("raw", recoveryKey, masterKey, { name: "AES-GCM", iv: vaultIv });

  // 5. EXPORT the key for the USER (The Backup File)
  const exportedRawKey = await window.crypto.subtle.exportKey("raw", recoveryKey);

// // 6. STORE the key in the browser's IndexedDB
// const db = await openDB(DB_NAME, 2);
// await db.put(STORE_NAME, exportedRawKey, 'recovery_key');
  // 1. Create the full object for the DOWNLOAD (local)
const securityDataForDownload = { 
  salt: Array.from(salt),
  recoveryVault: Array.from(new Uint8Array(wrappedRecoveryKey)),
  vaultIv: Array.from(vaultIv),
  rawKey: Array.from(new Uint8Array(exportedRawKey)) // Give this to user
};

  // 2. Create the stripped object for the DATABASE (server)
const securityDataForServer = { 
  salt: Array.from(salt),
  recoveryVault: Array.from(new Uint8Array(wrappedRecoveryKey)),
  vaultIv: Array.from(vaultIv)
  // NOTICE: No rawKey here!
};
  // // Convert ArrayBuffer to Array for storage
  // const securityObject = { 
  //   salt : Array.from(salt),
  //   recoveryVault : Array.from(new Uint8Array(wrappedRecoveryKey)),
  //   vaultIv : Array.from(vaultIv)
  // }
  // setProfileData(prevData =>({...prevData, security:securityObject}));
    

    
    setIsSubmitting(true);
    setIsSubmitting(true);
    setIsSubmitting(true);
    setIsSubmitting(true);
    setIsSubmitting(true);
    try {
      // Prepare registration data (use trimmed values, remove confirmPassword, keep security object)
      const registrationData = {
        username: trimmedUsername,
        email: trimmedEmail,
        password: trimmedPassword,
        security: securityDataForServer
      };
      console.log(registrationData);
      console.log("Security object:",registrationData.security);
      const res = await axiosInstance.post("/users/register", registrationData);
      
      console.log(res.data.message);
      
      // Show recovery key download modal after successful registration
      // Use securityObject directly since state update is async
      if (securityDataForDownload) {
        const recoveryDataToStore = {
          email: trimmedEmail,
          security: securityDataForDownload // This has the rawKey!
        };
        
        sessionStorage.setItem('pendingRecoveryKey', JSON.stringify(recoveryDataToStore));
        setRecoveryData(recoveryDataToStore);
        
        setToast({ message: "Registration successful! Please download your recovery key.", type: "success" });
        // Navigate to recovery key hash route
        navigation('#recovery-key');
        setShowRecoveryModal(true);
      } else {
        // If no recovery key, just navigate
        setToast({ message: "Registration is successful! Redirecting to login...", type: "success" });
        setProfileData(initialState);
        setTimeout(() => {
          navigate("/login");
        }, 2500);
      }
      setIsSubmitting(false);
      setIsSubmitting(false);
      setIsSubmitting(false);
      setIsSubmitting(false);
      setIsSubmitting(false);
      
    } catch (err) {
      console.log(err);
      setIsSubmitting(false);
      setIsSubmitting(false);
      setIsSubmitting(false);
      setIsSubmitting(false);
      setIsSubmitting(false);
      if (isSecurityBlockError(err)) {
        return;
      }
      setToast({
        message: err.response?.data?.message || "Registration failed. Please try again.",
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
          duration={2500}
        />
      )}
      
      {/* Recovery Key Download Modal */}
      {showRecoveryModal && (recoveryData || profileData.security) && (
        <RecoveryKeyDownloadModal
          isOpen={showRecoveryModal}
          onClose={handleRecoveryModalClose}
          onDownload={handleRecoveryDownload}
          userEmail={recoveryData?.email || profileData.email}
        />
      )}
      <div className="flex justify-center items-center">
        <div 
          className="flex flex-col items-center bg-slate-800/10 backdrop-blur-xl shadow-2xl rounded-md border border-amber-50 mt-10 px-18 py-10 mb-32"
          style={{ 
            minWidth: '700px', 
            maxWidth: '1152px'
          }}
        >
          <div className="bg-linear-to-br from-cyan-500 to-blue-500 w-18 h-18 rounded-3xl flex items-center justify-center border border-cyan-400 mx-auto">
            <UserPlus className="text-white w-10 h-10" />
          </div>
          <h2 className="text-white font-bold text-[32px] mt-3">Create Account</h2>
          <p className="text-slate-300 text-[20px] font-semibold mt-2 mb-3">
            Create your account to securely access DigiVault.
          </p>
          <div className="h-px w-full bg-linear-to-r from-transparent via-cyan-500 to-transparent mt-3"></div>

          <form className="max-w-xl min-w-150 flex flex-col gap-3">
            <div className="relative group">
              <label className={styles.labelBase}>Username</label>
              <div className="relative">
                <User className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-500 pointer-events-none" />
                {profileData.username && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2">
                    {usernameStatus.checking ? (
                      <div className="w-5 h-5 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin"></div>
                    ) : usernameStatus.available === true ? (
                      <CheckCircle className="w-5 h-5 text-green-400" />
                    ) : usernameStatus.available === false ? (
                      <AlertCircle className="w-5 h-5 text-red-400" />
                    ) : null}
                  </div>
                )}
                <input
                  className={`${styles.inputFieldWithRightIcon} ${
                    usernameStatus.available === false 
                      ? 'border-red-400 focus:border-red-400 focus:ring-red-400' 
                      : usernameStatus.available === true 
                      ? 'border-green-400 focus:border-green-400 focus:ring-green-400' 
                      : ''
                  }`}
                  placeholder="Enter the username"
                  name="username"
                  value={profileData.username}
                  onChange={handleChange}
                />
              </div>
              {profileData.username && usernameStatus.message && (
                <p className={`text-sm mt-1 ml-1 ${
                  usernameStatus.available === true 
                    ? 'text-green-400' 
                    : usernameStatus.available === false 
                    ? 'text-red-400' 
                    : 'text-slate-400'
                }`}>
                  {usernameStatus.message}
                </p>
              )}
            </div>
            <div className="relative group">
              <label className={styles.labelBase}>Email Id</label>
              <div className="relative">
                <MailIcon className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-500 pointer-events-none" />
                {profileData.email && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2">
                    {emailStatus.checking ? (
                      <div className="w-5 h-5 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin"></div>
                    ) : emailStatus.available === true ? (
                      <CheckCircle className="w-5 h-5 text-green-400" />
                    ) : emailStatus.available === false ? (
                      <AlertCircle className="w-5 h-5 text-red-400" />
                    ) : null}
                  </div>
                )}
                <input
                  className={`${styles.inputFieldWithRightIcon} ${
                    emailStatus.available === false 
                      ? 'border-red-400 focus:border-red-400 focus:ring-red-400' 
                      : emailStatus.available === true 
                      ? 'border-green-400 focus:border-green-400 focus:ring-green-400' 
                      : ''
                  }`}
                  placeholder="Enter Email Id"
                  name="email"
                  value={profileData.email}
                  onChange={handleChange}
                />
              </div>
              {profileData.email && emailStatus.message && (
                <p className={`text-sm mt-1 ml-1 ${
                  emailStatus.available === true 
                    ? 'text-green-400' 
                    : emailStatus.available === false 
                    ? 'text-red-400' 
                    : 'text-slate-400'
                }`}>
                  {emailStatus.message}
                </p>
              )}
            </div>
            <div className="relative group">
              <label className={styles.labelBase}>Password</label>
              <div className="relative">
                <Lock className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-500 pointer-events-none" />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-300 hover:text-slate-200 cursor-pointer p-1"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <Eye className="w-6 h-6" /> : <EyeOff className="w-6 h-6" />}
                </button>
                <input
                  className={`${styles.inputFieldWithRightIcon} hide-browser-password-icon`}
                  placeholder="Enter the password"
                  name="password"
                  value={profileData.password}
                  onChange={handleChange}
                  onFocus={handleFocus}
                  onBlur={()=>setFocusPassword(false)}
                  type={showPassword ? "text" : "password"}
                />
              </div>
              {profileData.password && strengthInfo && (
                <div className="flex items-center gap-2 mt-2">
                  <div className="flex-1 h-1.5 rounded-full bg-slate-700/80 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: strengthInfo.width, backgroundColor: strengthInfo.color }}
                    />
                  </div>
                  <span
                    className="text-sm font-semibold min-w-[5.5rem] text-right tabular-nums"
                    style={{ color: strengthInfo.color }}
                  >
                    {strengthInfo.label}
                  </span>
                </div>
              )}
            </div>
            {focusPassword && profileData.password && (
              <div className="flex flex-col w-full mb-5 mt-3 p-5 gap-2 bg-slate-900/40 backdrop-blur-sm rounded-md border border-slate-600">
                <p className="text-slate-200 font-medium text-[17px] mb-1">
                  Password must contain:
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <RuleItem
                    fullfilled={passwordRules.minLength}
                    text="At least 8 characters"
                  />
                  <RuleItem
                    fullfilled={passwordRules.hasUpperCase}
                    text="One uppercase letter (A-Z)"
                  />
                  <RuleItem
                    fullfilled={passwordRules.hasLowerCase}
                    text="One lowercase letter (a-z)"
                  />
                  <RuleItem
                    fullfilled={passwordRules.hasNumber}
                    text="One number (0-9)"
                  />
                  <RuleItem
                    fullfilled={passwordRules.hasSpecialChar}
                    text="One special character (!@#$%^&*)"
                  />
                </div>
              </div>
            )}
            <div className="relative group">
              <label className={styles.labelBase}>Confirm Password</label>
              <div className="relative">
                <Lock className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-500 pointer-events-none" />
                <button
                  type="button"
                  aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-300 hover:text-slate-200 cursor-pointer p-1"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                >
                  {showConfirmPassword ? <Eye className="w-6 h-6" /> : <EyeOff className="w-6 h-6" />}
                </button>
                <input
                  className={`${styles.inputFieldWithRightIcon} hide-browser-password-icon ${
                    confirmPasswordStatus.matches === false 
                      ? 'border-red-400 focus:border-red-400 focus:ring-red-400' 
                      : confirmPasswordStatus.matches === true 
                      ? 'border-green-400 focus:border-green-400 focus:ring-green-400' 
                      : ''
                  }`}
                  placeholder="Confirm you password"
                  name="confirmPassword"
                  value={profileData.confirmPassword}
                  onChange={handleChange}
                  type={showConfirmPassword ? "text" : "password"}
                />
              </div>
              {profileData.confirmPassword && confirmPasswordStatus.message && (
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
            </div>
            <button
              className="w-full h-14 rounded-md bg-linear-to-r from-blue-500 via-cyan-500 to-blue-500 mt-8 mb-4 text-white font-semibold text-[20px] p-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              type="submit"
              onClick={validateForm}
              disabled={
                isSubmitting ||
                (Boolean(String(profileData.password || '').trim()) && !isPasswordValid)
              }
            >
              {isSubmitting ? (
                <>
                  <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Creating Account..
                </>
              ) : (
                "Sign up"
              )}
            </button>
            <div className="flex justify-center gap-2 mb-2">
              <p className="text-slate-300 text-[18px]">
                Already have an account?
              </p>
              <button
                className="text-cyan-400 font-semibold text-[18px] cursor-pointer"
                onClick={handleSignIn}
              >
                Sign in
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}

export default Register;
