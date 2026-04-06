/**
 * DigiVault Recovery Key Parser
 * Extracts the raw recovery key from the .txt certificate file.
 * * @param {File} file - The file object from the file input/drop zone.
 * @returns {Promise<Uint8Array>} - The 256-bit raw recovery key.
 */
export const extractKeyFromCertificate = async (file) => {
  const { rawKeyBytes } = await extractKeyAndSecurityFromCertificate(file);
  return rawKeyBytes;
};

/**
 * Extracts both the raw recovery key and the file's security metadata (salt, recoveryVault, vaultIv).
 * Use this when you need to verify the file matches the user's current account (e.g. reset password).
 * @param {File} file - The file object from the file input/drop zone.
 * @returns {Promise<{ rawKeyBytes: Uint8Array, fileSecurity: { salt: number[], recoveryVault: number[], vaultIv: number[] } }>}
 */
export const extractKeyAndSecurityFromCertificate = async (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const content = e.target.result;

        // Match JSON block: "MACHINE READABLE DATA (JSON)" then = line, then capture until next "=... END" OR end of file (so both initial and updated certificates work)
        const jsonRegex = /MACHINE READABLE DATA \(JSON\)\s*=+\s*([\s\S]*?)(?==+\s*END|$)/;
        const match = content.match(jsonRegex);

        if (!match || !match[1]) {
          throw new Error("Invalid DigiVault certificate: Machine-readable data block not found.");
        }

        const jsonStr = match[1].trim();
        if (!jsonStr) {
          throw new Error("Invalid DigiVault certificate: Machine-readable data block is empty.");
        }

        const parsedData = JSON.parse(jsonStr);

        const rawKeyArray = parsedData.security?.rawKey;
        if (!rawKeyArray || !Array.isArray(rawKeyArray)) {
          throw new Error("Invalid certificate: Master recovery key (rawKey) is missing.");
        }

        const rawKeyBytes = new Uint8Array(rawKeyArray);

        const sec = parsedData.security;
        if (!sec || !Array.isArray(sec.salt) || !Array.isArray(sec.recoveryVault) || !Array.isArray(sec.vaultIv)) {
          throw new Error("Invalid certificate: Security metadata (salt, recoveryVault, vaultIv) is missing.");
        }

        const fileSecurity = {
          salt: Array.from(sec.salt),
          recoveryVault: Array.from(sec.recoveryVault),
          vaultIv: Array.from(sec.vaultIv),
        };

        resolve({ rawKeyBytes, fileSecurity });
      } catch (err) {
        console.error("Parsing Error:", err);
        reject(new Error("Failed to parse the recovery file. Please ensure it is the original .txt certificate."));
      }
    };

    reader.onerror = () => reject(new Error("Error reading the file."));
    reader.readAsText(file);
  });
};