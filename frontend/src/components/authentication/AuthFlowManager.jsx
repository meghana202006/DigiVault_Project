import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useHashRoute } from "../hooks/useHashRoute";
import VerifyOtpStep from "./steps/VerifyOtpStep";
import EmailStep from "./steps/EmailStep";
import ResetPassword from "./steps/ResetPassword";
import Login from "./Login";
import ResetSuccessStep from "./steps/ResetSuccessStep";
import UpdatedRecoveryKeyDownloadModal from "../shared/UpdatedRecoveryKeyDownloadModal";
import { downloadUpdatedCertificate } from "../../utils/recoveryKeyDownload";

const STORAGE_KEY_UPDATED_RECOVERY = "pendingUpdatedRecoveryKey";

function UpdatedRecoveryKeyDownloadModalWrapper({ onClose, navigation, navigate }) {
  const [payload, setPayload] = useState(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY_UPDATED_RECOVERY);
      if (!raw) {
        if (navigate) navigate("/login#success", { replace: true });
        else navigation("#success");
        return;
      }
      const parsed = JSON.parse(raw);
      if (parsed?.email && Array.isArray(parsed?.rawKey) && parsed?.security) {
        setPayload(parsed);
      } else {
        sessionStorage.removeItem(STORAGE_KEY_UPDATED_RECOVERY);
        if (navigate) navigate("/login#success", { replace: true });
        else navigation("#success");
      }
    } catch {
      sessionStorage.removeItem(STORAGE_KEY_UPDATED_RECOVERY);
      if (navigate) navigate("/login#success", { replace: true });
      else navigation("#success");
    }
  }, [navigation, navigate]);

  const handleDownload = () => {
    if (!payload) return;
    downloadUpdatedCertificate(
      payload.email,
      new Uint8Array(payload.rawKey),
      payload.security
    );
  };

  // Master Recovery Key preview: first 4 + dots + last 4 of Base64
  const keyPreview = (() => {
    if (!payload?.rawKey || !Array.isArray(payload.rawKey)) return "rk-••••••••";
    try {
      const bytes = new Uint8Array(payload.rawKey);
      const base64 = btoa(String.fromCharCode(...bytes));
      if (base64.length >= 8) return base64.slice(0, 4) + "............" + base64.slice(-4);
      return base64.length > 0 ? base64 : "rk-••••••••";
    } catch {
      return "rk-••••••••";
    }
  })();

  if (!payload) return null;

  const handleDownloaded = () => {
    sessionStorage.removeItem(STORAGE_KEY_UPDATED_RECOVERY);
    window.location.hash = "";
  };

  return (
    <UpdatedRecoveryKeyDownloadModal
      isOpen={true}
      userEmail={payload.email}
      keyPreview={keyPreview}
      onClose={onClose}
      onDownload={handleDownload}
      onDownloaded={handleDownloaded}
    />
  );
}

function AuthFlowManager() {
  const { step, close, navigation  } = useHashRoute();
  const navigate = useNavigate();
  const [sharedData, setSharedData] = useState({ email: "", flowType: "", otp: "", password: "" });

  //Centralized function for transition between steps (password only for LOGIN flow, to derive master key after OTP)
  const startFlow = (email, flowType, nextHash, password = "") => {
    setSharedData({ email, flowType, otp: "", password });
    window.location.hash = nextHash;
  };

  // Function to update OTP when verified
  const handleOtpVerified = (otp) => {
    setSharedData((prev) => ({ ...prev, otp }));
  };

  return (
    <>
    <div className="relative">
      <Login onLoginSuccess={(data) => {
        const email = typeof data === 'string' ? data : data?.email;
        const password = typeof data === 'object' ? data?.password : '';
        startFlow(email, 'LOGIN', '#verify-identity', password);
      }}/>
      {step && (
        <div className={`fixed inset-0 z-50 flex justify-center p-4 ${step === "reset-password" ? "items-start pt-24" : "items-center"}`}>
          <div
            className="absolute inset-0 bg-gray-900/60 backdrop-blur-sm"
            onClick={close}
          />
          
          {step === "verify" && (
            <VerifyOtpStep
              email={sharedData.email}
              flowType={sharedData.flowType}
              password={sharedData.password}
              onSuccess={(otp)=>{
                if(sharedData.flowType === 'LOGIN') {
                  setSharedData((prev) => ({ ...prev, password: '' }));
                  navigate('/vault', { replace: true });
                } else {
                  handleOtpVerified(otp);
                  navigation('#reset-password');
                }
              }}
            />
          )}
          { step === "forgot-password" && (
            <EmailStep onNext={(email)=> startFlow(email,"RESET","#verify-identity")}/>
          )}
          { step === "reset-password" && (
            <ResetPassword
              email={sharedData.email}
              otp={sharedData.otp}
              onNext={() => navigation('#success')}
              onResetSuccess={(payload) => {
                try {
                  sessionStorage.setItem(STORAGE_KEY_UPDATED_RECOVERY, JSON.stringify(payload));
                  navigation("#updated-recovery-key");
                } catch (e) {
                  console.error("Failed to store updated recovery payload", e);
                  navigation("#success");
                }
              }}
            />
          )}
          { step === "updated-recovery-key" && (
            <UpdatedRecoveryKeyDownloadModalWrapper
              onClose={() => {
                sessionStorage.removeItem(STORAGE_KEY_UPDATED_RECOVERY);
                window.location.hash = "";
              }}
              navigation={navigation}
              navigate={navigate}
            />
          )}
          {
            step === "success" && (
              <ResetSuccessStep onClose={close} />
            )
          }
          
        </div>
      )}
      </div>
    </>
  );
}

export default AuthFlowManager;
