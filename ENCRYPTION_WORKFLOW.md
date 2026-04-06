# 🔐 DigiVault Encryption Workflow Documentation

## Complete Encryption Flow: User Input → MEGA Storage

---

## 📋 Table of Contents

1. [Phase 1: Master Key Setup (Registration)](#phase-1-master-key-setup-registration)
2. [Phase 2: File Upload and Encryption (Frontend)](#phase-2-file-upload-and-encryption-frontend)
3. [Phase 3: Upload to Backend](#phase-3-upload-to-backend)
4. [Phase 4: Backend Processing](#phase-4-backend-processing)
5. [Security Summary](#security-summary)
6. [Complete Flow Diagram](#complete-flow-diagram)
7. [Important Security Points](#important-security-points)

---

## Phase 1: Master Key Setup (Registration)

### Overview
During user registration, a master key is derived from the user's password and stored securely in the browser's IndexedDB.

### Step-by-Step Process

```
1. User Registration (Register.jsx)
   ↓
2. Generate Random Salt
   - Algorithm: crypto.getRandomValues()
   - Size: 12 bytes
   - Stored in: MongoDB (user.security.salt)
   ↓
3. Derive Master Key (genMasterKey.js)
   - Input: User Password (string)
   - Algorithm: PBKDF2
   - Hash: SHA-256
   - Iterations: 100,000
   - Salt: Random 12 bytes (from step 2)
   - Output: AES-256-GCM CryptoKey (master key)
   ↓
4. Store Master Key (dbStorage.js)
   - Location: IndexedDB
   - Database: 'DigiVault_Security'
   - Store: 'keys'
   - Key: 'master_key'
   - Value: CryptoKey object (NEVER leaves browser)
   ↓
5. Generate Recovery Key (optional)
   - Random AES-256-GCM key
   - Wrapped with Master Key
   - Stored in MongoDB (encrypted)
```

### Code References

**File: `frontend/src/utils/megaHelpers/genMasterKey.js`**
```javascript
export async function deriveMasterKey(userPassword, salt){
    const encoder = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
        "raw",
        encoder.encode(userPassword),
        { name: "PBKDF2" },
        false,
        ["deriveKey"]
    );
    return await crypto.subtle.deriveKey(
        {
            name: "PBKDF2",
            salt: salt,
            iterations: 100000,
            hash: "SHA-256"
        },
        baseKey,
        { name: "AES-GCM" , length: 256 },
        false,
        ["encrypt", "decrypt", "wrapKey", "unwrapKey"]
    );
}
```

**File: `frontend/src/utils/megaHelpers/dbStorage.js`**
```javascript
const DB_NAME = 'DigiVault_Security';
const STORE_NAME = 'keys';

// Store master key in IndexedDB
await db.put(STORE_NAME, masterKey, 'master_key');

// Retrieve master key
const masterKey = await db.get(STORE_NAME, 'master_key');
```

---

## Phase 2: File Upload and Encryption (Frontend)

### Overview
When a user uploads a file, it is encrypted client-side before being sent to the backend. The encryption process uses a unique file key that is wrapped with the master key.

### Step-by-Step Process

#### **STEP 1: User Selects File** (UploadFileModal.jsx)
- User clicks "Upload file" button
- Selects file from device
- File object is stored in state

#### **STEP 2: File Type Detection** (0-5% progress)
- Read magic numbers (file headers)
- Determine section: Documents/Images/Audio/Videos
- Example: PDF → Documents, JPEG → Images

**File: `frontend/src/utils/fileTypeDetection.js`**
- Uses magic numbers to detect file type accurately
- Returns section type for proper categorization

#### **STEP 3: Retrieve Master Key** (5-10% progress)
- Open IndexedDB: 'DigiVault_Security'
- Get 'master_key' from 'keys' store
- Returns: CryptoKey object

**File: `frontend/src/utils/megaHelpers/dbStorage.js`**
```javascript
const getMasterKey = async() => {
    const db = await openDB(DB_NAME, 2);
    const masterKey = await db.get(STORE_NAME, 'master_key');
    if(!masterKey){
        throw new Error('Master key not found');
    }
    return masterKey;
}
```

#### **STEP 4: Generate File Key** (10-15% progress)
- Algorithm: AES-GCM
- Length: 256 bits
- Method: `window.crypto.subtle.generateKey()`
- Usages: `["encrypt", "decrypt", "wrapKey", "unwrapKey"]`
- Result: Unique file key (CryptoKey) for this file

#### **STEP 5: Generate IV (Initialization Vector)**
- Algorithm: `crypto.getRandomValues()`
- Size: 12 bytes (Uint8Array)
- Purpose: Ensures same file encrypted differently each time

#### **STEP 6: Encrypt File Data** (15-20% progress)
- Input: File buffer (ArrayBuffer from `file.arrayBuffer()`)
- Algorithm: AES-GCM
- Key: File key (from Step 4)
- IV: Random 12 bytes (from Step 5)
- Method: `window.crypto.subtle.encrypt()`
- Output: Encrypted data (ArrayBuffer)

#### **STEP 7: Wrap File Key** (20-25% progress)
- Purpose: Encrypt the file key with master key
- Algorithm: AES-GCM
- Key: Master key (from IndexedDB)
- IV: Same IV as file encryption (from Step 5)
- Method: `window.crypto.subtle.wrapKey()`
- Input: File key (raw format)
- Output: Wrapped key (ArrayBuffer)

**File: `frontend/src/utils/megaHelpers/fileEncryption.js`**
```javascript
export async function encryptFile(file, masterKey){
    // Generate unique file key
    const fileKey = await window.crypto.subtle.generateKey({
        name: "AES-GCM",
        length: 256
    }, true, ["encrypt", "decrypt", "wrapKey", "unwrapKey"]);
    
    // Generate IV
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    
    // Convert file to buffer
    const fileBuffer = await file.arrayBuffer();
    
    // Encrypt file data with file key
    const encryptedData = await window.crypto.subtle.encrypt({
        name: "AES-GCM",
        iv: iv
    }, fileKey, fileBuffer);
    
    // Wrap (encrypt) file key with master key
    const wrappedKey = await window.crypto.subtle.wrapKey(
        "raw", fileKey, masterKey, { name: "AES-GCM" , iv: iv}
    );
    
    return {
        encryptedData,
        wrappedKey,
        iv : Array.from(iv)
    };
}
```

#### **STEP 8: Prepare FormData** (25% progress)
Create FormData object with:

**a) Encrypted File:**
- `encryptedData` → `Blob([encryptedData], 'application/octet-stream')`
- Field name: `'file'`
- Filename: original filename

**b) Wrapped Key:**
- `wrappedKey` → `Blob([wrappedKey], 'application/octet-stream')`
- Field name: `'wrappedKey'`

**c) Metadata (JSON string):**
```json
{
  "originalName": "document.pdf",
  "mimeType": "application/pdf",
  "sectionType": "Documents",
  "size": 1024000,
  "iv": "[12,34,56,...]"
}
```
- Field name: `'metadata'`

**File: `frontend/src/components/shared/UploadFileModal.jsx`**
```javascript
const {encryptedData, wrappedKey, iv} = await encryptFile(selectedFile.file, masterKey);

const formData = new FormData();
const fileBlob = new Blob([encryptedData], { type: 'application/octet-stream' });
const wrappedKeyBlob = new Blob([wrappedKey], { type: 'application/octet-stream' });

formData.append('metadata', JSON.stringify({
  originalName: selectedFile.file.name,
  mimeType: selectedFile.file.type,
  sectionType: section,
  size: selectedFile.file.size,
  iv: JSON.stringify(iv)
}));

formData.append('wrappedKey', wrappedKeyBlob);
formData.append('file', fileBlob, selectedFile.file.name);
```

---

## Phase 3: Upload to Backend

### Overview
The encrypted file, wrapped key, and metadata are sent to the backend via HTTP POST request.

### Step-by-Step Process

#### **STEP 9: HTTP POST Request** (25-90% progress)
- **Endpoint:** `POST /api/files/upload`
- **Headers:**
  - `Authorization: Bearer <JWT_TOKEN>`
  - `Content-Type: multipart/form-data`
- **Body:** FormData (from Step 8)
- **Progress Tracking:**
  - 25-90%: Network upload progress
  - Axios `onUploadProgress` callback

**File: `frontend/src/components/shared/UploadFileModal.jsx`**
```javascript
const response = await axiosInstance.post(
  '/files/upload',
  formData,
  {
    headers: {
      'Content-Type': 'multipart/form-data'
    },
    timeout: 0,
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    onUploadProgress: (progressEvent) => {
      if (progressEvent.total) {
        const percentCompleted = Math.round(
          (progressEvent.loaded * 100) / progressEvent.total
        );
        // Map upload progress to 25-90% range
        const mappedProgress = 25 + (percentCompleted * 0.65);
        targetProgressRef.current = Math.min(90, mappedProgress);
      }
    }
  }
);
```

---

## Phase 4: Backend Processing

### Overview
The backend receives the encrypted file stream, parses it, and uploads it to MEGA storage while storing metadata in MongoDB.

### Step-by-Step Process

#### **STEP 10: Authentication & Validation**
- Extract JWT token from Authorization header
- Decode token to get user email (`req.user.sub`)
- Find user in MongoDB by email
- Verify user has MEGA storage initialized

**File: `backend/src/controllers/files/fileController.js`**
```javascript
const userEmail = req.user.sub;
const user = await User.findOne({ email: userEmail.toLowerCase().trim() });

if(!user.megaStorage || !user.megaStorage.sectionNodeIds || user.megaStorage.sectionNodeIds.size === 0){
    return res.status(400).json({
        message:"User does not have a MEGA Storage setup"
    });
}
```

#### **STEP 11: Parse Multipart Stream (Busboy)**
- Initialize Busboy with request headers
- Stream parser for multipart/form-data

**File: `backend/src/controllers/files/fileController.js`**
```javascript
const busboy = Busboy({headers: req.headers});
```

#### **STEP 12: Extract Metadata**
- Busboy `'field'` event
- Field name: `'metadata'`
- Parse JSON string
- Extract: `originalName`, `mimeType`, `sectionType`, `size`, `iv`

```javascript
busboy.on('field', (fieldname, value) => {
    if(fieldname === 'metadata'){
        fileMetadata = JSON.parse(value);
    }
});
```

#### **STEP 13: Extract Wrapped Key**
- Busboy `'file'` event
- Field name: `'wrappedKey'`
- Collect chunks into Buffer
- Store in: `wrappedKeyBuffer`

```javascript
busboy.on('file', (fieldname, fileStream, info) => {
    if(fieldname === 'wrappedKey'){
        const chunks = [];
        fileStream.on('data', (chunk) => {
            chunks.push(chunk);
        });
        fileStream.on('end', () => {
            wrappedKeyBuffer = Buffer.concat(chunks);
        });
        return;
    }
});
```

#### **STEP 14: Determine Target Folder**
- Get user's MEGA section node IDs
- Map sectionType to MEGA folder:
  - `"Documents"` → Documents folder nodeId
  - `"Images"` → Images folder nodeId
  - `"Audio"` → Audio folder nodeId
  - `"Videos"` → Videos folder nodeId
- Find folder using `findFolderByNodeId()`

```javascript
const sectionNodeId = user.megaStorage.sectionNodeIds.get(fileMetadata.sectionType);
const targetFolder = await findFolderByNodeId(storage, sectionNodeId);
```

#### **STEP 15: Stream Encrypted File**
- Busboy `'file'` event
- Field name: `'file'`
- Stream: Encrypted file data (still encrypted)
- Size: `fileMetadata.size`
- Filename: `originalName`

#### **STEP 16: Upload to MEGA Storage**
- Connect to MEGA using user's credentials
- Get MEGA Storage instance
- Stream encrypted file directly to MEGA

**File: `backend/src/controllers/files/fileController.js`**
```javascript
const storage = await getStorage(user);

const uploadOptions = {
    name: finalFilename,
    size: fileSize,
    target: targetFolder  // Section folder (Documents/Images/etc.)
};

// MEGA uploads encrypted file (still encrypted)
megaUpload = storage.upload(uploadOptions, fileStream);

megaUpload.complete
    .then(async (file) => {
        // File uploaded successfully
        // Get MEGA link
        return new Promise((resolve, reject) => {
            file.link((err, megaLink) => {
                if(err) reject(err);
                resolve(megaLink);
            });
        });
    });
```

#### **STEP 17: Get MEGA Link**
- Call `file.link()` to get MEGA download link
- Link points to encrypted file on MEGA

#### **STEP 18: Store Metadata in MongoDB**
Create File document:

```javascript
const newFile = await File.create({
    user: user._id,
    name: finalFilename,
    originalName: finalFilename,
    mimeType: fileMetadata.mimeType,
    size: fileMetadata.size,  // Original size
    fileType: fileType,       // document/image/audio/video
    url: megaLink             // MEGA download link
});
```

**Note:** `wrappedKey` and `iv` are NOT stored in MongoDB currently. They are sent to backend but not saved (can be added to File schema later if needed).

#### **STEP 19: Send Success Response** (90-100% progress)
- Status: `201 Created`
- Response:
```json
{
  "message": "File uploaded successfully",
  "files": [
    {
      "id": "fileId",
      "name": "filename"
    }
  ]
}
```

---

## Security Summary

### What is Encrypted

1. **File Data**
   - Encrypted with file key (AES-256-GCM)
   - Each file has a unique encryption key
   - Stored encrypted in MEGA

2. **File Key**
   - Wrapped (encrypted) with master key (AES-256-GCM)
   - Currently sent to backend but not stored
   - Can be stored in MongoDB File schema if needed

3. **Master Key**
   - Derived from password (PBKDF2, 100k iterations)
   - Stored only in IndexedDB (browser)
   - Never leaves the client

4. **Recovery Key** (if generated)
   - Wrapped with master key
   - Stored encrypted in MongoDB

### What is NOT Encrypted

1. **File Metadata**
   - Name, size, mimeType stored in plain text in MongoDB
   - Can be encrypted if needed

2. **MEGA Link**
   - Stored in plain text in MongoDB
   - Can be encrypted using backend crypto utilities

3. **IV (Initialization Vector)**
   - Sent to backend but not stored
   - Can be stored in MongoDB File schema if needed

### Where Data is Stored

| Data Type | Storage Location | Encrypted? |
|-----------|-----------------|------------|
| Master Key | IndexedDB (browser) | No (derived from password) |
| Encrypted File | MEGA Cloud Storage | Yes (AES-256-GCM) |
| File Metadata | MongoDB | No (plain text) |
| Wrapped Key | Currently not stored | Yes (wrapped with master key) |
| IV | Currently not stored | No (random bytes) |
| MEGA Link | MongoDB | No (plain text) |

---

## Complete Flow Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                    USER INPUT (File)                         │
└────────────────────────────┬────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                      [FRONTEND]                              │
├─────────────────────────────────────────────────────────────┤
│ 1. File Type Detection                                       │
│ 2. Get Master Key (IndexedDB)                               │
│ 3. Generate File Key (AES-256-GCM)                           │
│ 4. Generate IV (12 bytes random)                            │
│ 5. Encrypt File Data (AES-GCM with file key)                │
│ 6. Wrap File Key (AES-GCM with master key)                   │
│ 7. Create FormData (encrypted file + wrapped key + metadata)│
└────────────────────────────┬────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                      [NETWORK]                               │
├─────────────────────────────────────────────────────────────┤
│ 8. POST /api/files/upload (multipart/form-data)              │
└────────────────────────────┬────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                      [BACKEND]                               │
├─────────────────────────────────────────────────────────────┤
│ 9. Authenticate User (JWT)                                  │
│ 10. Parse Stream (Busboy)                                   │
│ 11. Extract Metadata                                        │
│ 12. Extract Wrapped Key                                     │
│ 13. Find MEGA Target Folder                                 │
│ 14. Stream Encrypted File to MEGA                           │
│ 15. Get MEGA Link                                           │
│ 16. Store Metadata in MongoDB                               │
│ 17. Return Success Response                                 │
└────────────────────────────┬────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                  [MEGA STORAGE]                             │
├─────────────────────────────────────────────────────────────┤
│            Encrypted File Stored ✅                           │
└─────────────────────────────────────────────────────────────┘
```

---

## Important Security Points

### ✅ Security Features

1. **Client-Side Encryption**
   - Files are encrypted before leaving the browser
   - Backend never sees unencrypted file data

2. **Master Key Never Leaves Browser**
   - Stored only in IndexedDB
   - Never transmitted to server
   - Derived from password + salt

3. **Unique File Keys**
   - Each file has a randomly generated encryption key
   - Even identical files encrypt differently

4. **End-to-End Encryption**
   - File encrypted on client
   - Stays encrypted in transit
   - Stays encrypted in MEGA storage

5. **Strong Encryption Standards**
   - AES-256-GCM for file encryption
   - PBKDF2 with 100,000 iterations for key derivation
   - SHA-256 for hashing

6. **Secure Key Wrapping**
   - File keys wrapped with master key
   - Master key never exposed

### 🔒 Security Considerations

1. **Wrapped Key Storage**
   - Currently sent to backend but not stored
   - Should be stored in MongoDB for file decryption
   - Can be added to File schema

2. **IV Storage**
   - Currently sent to backend but not stored
   - Required for decryption
   - Should be stored in MongoDB File schema

3. **Metadata Encryption**
   - File names and metadata stored in plain text
   - Can be encrypted if needed for additional security

4. **MEGA Link Encryption**
   - MEGA links stored in plain text
   - Can be encrypted using backend crypto utilities

---

## File References

### Frontend Files

- `frontend/src/components/shared/UploadFileModal.jsx` - File upload UI and encryption orchestration
- `frontend/src/utils/megaHelpers/fileEncryption.js` - File encryption logic
- `frontend/src/utils/megaHelpers/genMasterKey.js` - Master key derivation
- `frontend/src/utils/megaHelpers/dbStorage.js` - IndexedDB storage for master key
- `frontend/src/utils/fileTypeDetection.js` - File type detection using magic numbers
- `frontend/src/components/authentication/Register.jsx` - User registration and master key setup

### Backend Files

- `backend/src/controllers/files/fileController.js` - File upload controller
- `backend/src/routes/fileRoutes.js` - File upload routes
- `backend/src/models/file.js` - File model schema
- `backend/src/config/mega.js` - MEGA storage configuration
- `backend/src/utils/crypto.js` - Backend crypto utilities

---

## Progress Tracking

### Upload Progress Stages

| Stage | Progress | Description |
|-------|----------|-------------|
| File Type Detection | 0-5% | Detecting file type using magic numbers |
| Master Key Retrieval | 5-10% | Getting master key from IndexedDB |
| File Key Generation | 10-15% | Generating unique file encryption key |
| File Encryption | 15-20% | Encrypting file data with file key |
| Key Wrapping | 20-25% | Wrapping file key with master key |
| Network Upload | 25-90% | Uploading encrypted file to backend |
| MEGA Processing | 90-100% | Backend processing and MEGA upload |

---

## Future Enhancements

### Potential Improvements

1. **Store Wrapped Key in MongoDB**
   - Add `wrappedKey` field to File schema
   - Store as Buffer or base64 string

2. **Store IV in MongoDB**
   - Add `iv` field to File schema
   - Store as array or base64 string

3. **Encrypt Metadata**
   - Encrypt file names and metadata
   - Use master key or separate metadata key

4. **Encrypt MEGA Links**
   - Encrypt MEGA download links
   - Use backend crypto utilities

5. **Key Rotation**
   - Implement master key rotation
   - Re-encrypt files with new keys

6. **Backup and Recovery**
   - Implement key backup mechanisms
   - Recovery key download and restoration

---

## Conclusion

The DigiVault encryption workflow ensures that:

- ✅ Files are encrypted before leaving the client
- ✅ Master keys never leave the browser
- ✅ Each file has a unique encryption key
- ✅ Encrypted files are stored securely in MEGA
- ✅ Metadata is stored separately in MongoDB
- ✅ End-to-end encryption is maintained throughout

This architecture provides strong security while maintaining usability and performance.

---

**Document Version:** 1.0  
**Last Updated:** 2024  
**Project:** DigiVault - Secure Cloud Storage Application

