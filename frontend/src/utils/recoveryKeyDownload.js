/**
 * Recovery Key Download Utility
 * Handles professional formatting and secure file saving.
 */

const arrayToHex = (array) => {
    return Array.from(array)
        .map(num => num.toString(16).padStart(2, '0'))
        .join('');
};

/**
 * Generates professional recovery key file content
 */
export const generateRecoveryKeyFile = (security, userEmail) => {
    const timestamp = new Date().toISOString();
    const formattedDate = new Date(timestamp).toLocaleString();
    
    const rawKeyBytes = new Uint8Array(security.rawKey);
    const recoveryKeyBase64 = btoa(String.fromCharCode(...rawKeyBytes));
    
    return `===========================================================
DIGIVAULT - SECURE RECOVERY CERTIFICATE
===========================================================

Account Email: ${userEmail}
Issued On:     ${formattedDate}

IMPORTANT: Keep this file in a safe, offline location.
If you lose your password AND this key, your data is 
PERMANENTLY UNRECOVERABLE.

===========================================================
1. MASTER RECOVERY KEY (Base64)
===========================================================
KEY: ${recoveryKeyBase64}

===========================================================
2. TECHNICAL ENCRYPTION METADATA (Hex)
===========================================================
Salt:           ${arrayToHex(security.salt)}
Recovery Vault: ${arrayToHex(security.recoveryVault)}
Vault IV:       ${arrayToHex(security.vaultIv)}

===========================================================
3. MACHINE READABLE DATA (JSON)
===========================================================
${JSON.stringify({
    account: userEmail,
    timestamp: timestamp,
    security: security,
    format: "DigiVault_v1"
}, null, 2)}

===========================================================
END OF RECOVERY CERTIFICATE
===========================================================`;
};

/**
 * Robust Save Utility (Handles File System API + Legacy Fallback)
 */
export const downloadFileWithSaveDialog = async (content, filename, mimeType = 'text/plain') => {
    try {
        if ('showSaveFilePicker' in window) {
            try {
                const fileHandle = await window.showSaveFilePicker({
                    suggestedName: filename,
                    types: [{
                        description: 'Text file',
                        accept: { 'text/plain': ['.txt'] }
                    }]
                });
                const writable = await fileHandle.createWritable();
                await writable.write(content);
                await writable.close();
                return true;
            } catch (err) {
                if (err.name === 'AbortError') return false;
                console.warn('File System Access API failed, using fallback.');
            }
        }

        // Fallback
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        
        setTimeout(() => {
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
        }, 100);
        
        return true;
    } catch (error) {
        console.error('Download error:', error);
        return false;
    }
};

/**
 * Generates and downloads the updated recovery key certificate (e.g. after password reset).
 * Uses the same Master Recovery Key (rawKeyBytes) with updated salt/recoveryVault/vaultIv metadata.
 * @param {string} email - User's account email
 * @param {Uint8Array|ArrayLike<number>} rawKeyBytes - The 256-bit raw recovery key (unchanged)
 * @param {{ salt: ArrayLike<number>, recoveryVault: ArrayLike<number>, vaultIv: ArrayLike<number> }} security - Updated encryption metadata (no rawKey)
 */
export const downloadUpdatedCertificate = (email, rawKeyBytes, security) => {
  const toHex = (arr) => Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
  const bytes = new Uint8Array(rawKeyBytes);
  const base64Key = btoa(String.fromCharCode(...bytes));

  const certificateContent = `===========================================================
DIGIVAULT - UPDATED SECURE RECOVERY CERTIFICATE
===========================================================
Account Email: ${email}
Updated On:    ${new Date().toLocaleString()}

IMPORTANT: This is your updated certificate following a password reset.
The Master Recovery Key remains the same, but the metadata has been updated.
===========================================================
1. MASTER RECOVERY KEY (Base64)
===========================================================
KEY: ${base64Key}

===========================================================
2. TECHNICAL ENCRYPTION METADATA (Hex)
===========================================================
Salt:           ${toHex(security.salt)}
Recovery Vault: ${toHex(security.recoveryVault)}
Vault IV:       ${toHex(security.vaultIv)}

===========================================================
3. MACHINE READABLE DATA (JSON)
===========================================================
${JSON.stringify({
  account: email,
  timestamp: new Date().toISOString(),
  security: {
    rawKey: Array.from(bytes),
    salt: Array.from(security.salt),
    recoveryVault: Array.from(security.recoveryVault),
    vaultIv: Array.from(security.vaultIv)
  },
  format: "DigiVault_Updated_v1"
}, null, 2)}
`;

  const blob = new Blob([certificateContent], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `DigiVault_RecoveryKey_${email}_${Date.now()}.txt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

/**
 * Triggers the professional Recovery Key download
 */
export const downloadRecoveryKey = async (security, email) => {
  try {
    if (!security || !security.rawKey) {
      console.error('Recovery key download: security or rawKey missing');
      return false;
    }

    // Use the formatter to create the text content
    const fileContent = generateRecoveryKeyFile(security, email);
    const randomNo = Date.now();
    const filename = `DigiVault_RecoveryKey_${email}_${randomNo}.txt`;

    // Execute the download using the specialized utility
    return await downloadFileWithSaveDialog(fileContent, filename);
  } catch (error) {
    console.error("Recovery key download failed:", error);
    return false;
  }
};
