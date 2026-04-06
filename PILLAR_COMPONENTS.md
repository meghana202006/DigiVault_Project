# DigiVault - Main Pillar Components

## 🏛️ Overview

These are the **foundational components** that form the core infrastructure of DigiVault. Without these pillars, the entire application cannot function. They handle routing, security, authentication, encryption, and data management - the essential building blocks that everything else depends on.

---

## 🎯 The 8 Main Pillars

### **1. Router.jsx** - Application Routing Foundation
**Location**: `frontend/src/components/Routes/Router.jsx`

**Why it's a Pillar:**
- Defines the entire application's route structure
- Separates public routes (Home, Login, Register) from protected routes (Vault)
- Implements nested routing architecture for `/vault/*` paths
- All navigation and page rendering depends on this component

**Key Responsibilities:**
- Configures React Router with `createBrowserRouter`
- Wraps protected routes with `ProtectedRoute` guard
- Defines parent-child route relationships:
  - `PublicLayout` → Home, Login, Register
  - `VaultLayout` → Dashboard, Documents, Images, Audio, Videos
- Enables deep linking and browser history navigation

**Dependencies:**
- React Router DOM v6
- All page components (Home, Login, Register, Dashboard, etc.)
- ProtectedRoute component

**Impact if Removed:**
- Application would have no routing structure
- Users couldn't navigate between pages
- No way to access different sections

---

### **2. ProtectedRoute.jsx** - Security Guard
**Location**: `frontend/src/components/shared/ProtectedRoute.jsx`

**Why it's a Pillar:**
- Acts as the **first line of defense** for all authenticated routes
- Prevents unauthorized access to protected content
- Manages token validation and refresh logic
- Controls access to the entire vault system

**Key Responsibilities:**
- Checks for access token in `localStorage`
- Validates authentication status on mount
- Automatically attempts token refresh if access token is invalid
- Redirects unauthenticated users to login page
- Preserves attempted location for post-login redirect
- Shows loading state during authentication check

**Security Features:**
- Token existence validation
- Automatic token refresh via `/api/users/refreshToken`
- Secure redirect handling
- Prevents flash of protected content

**Dependencies:**
- React Router (`Navigate`, `useLocation`)
- Axios for token refresh API calls
- localStorage for token storage

**Impact if Removed:**
- All protected routes would be accessible without authentication
- No security barrier between public and private content
- Users could access vault without logging in

---

### **3. VaultLayout.jsx** - Authenticated User Interface Foundation
**Location**: `frontend/src/components/VaultLayout.jsx`

**Why it's a Pillar:**
- Provides the **main layout structure** for all authenticated user interactions
- Houses the navigation system, header, and content area
- Manages user data fetching and display
- Enables smooth transitions between sections

**Key Responsibilities:**
- Grid layout: Navigation Panel (320px) + Main Content Area
- Integrates `NavigationPanel`, `VaultHeader`, and `SearchBar`
- Provides `<Outlet />` for nested route rendering (Dashboard, Documents, etc.)
- Manages scroll behavior (scroll-to-top on route change)
- Handles section transition animations
- Fetches and displays user information via `useUser` hook

**Layout Structure:**
```
VaultLayout
├── NavigationPanel (Left Sidebar - 320px)
└── Main Content Area
    ├── VaultHeader (User Info)
    ├── SearchBar (Global Search)
    └── <Outlet /> (Dynamic Content: Dashboard, Documents, etc.)
```

**Dependencies:**
- `useUser` hook for user data
- `NavigationPanel` component
- `VaultHeader` component
- `SearchBar` component
- React Router (`Outlet`, `useLocation`)

**Impact if Removed:**
- No consistent layout for authenticated users
- Each section would need to implement its own layout
- Navigation system would be fragmented
- User experience would be inconsistent

---

### **4. Authentication System** - User Access Control
**Components**: `Login.jsx`, `Register.jsx`, `AuthFlowManager.jsx`

**Why it's a Pillar:**
- Controls **who can access** the application
- Manages user registration, login, and password reset flows
- Handles OTP-based multi-factor authentication
- Derives and stores master keys for encryption

#### **4a. Login.jsx**
**Location**: `frontend/src/components/authentication/Login.jsx`

**Key Responsibilities:**
- User credential validation (email, password)
- API communication with backend login endpoint
- OTP requirement detection (checks refresh token validity)
- Master key derivation and storage after successful login
- Navigation to OTP verification or vault based on authentication state

**Critical Functions:**
- Form submission with Enter key support
- Password visibility toggle
- Token storage in localStorage
- Master key storage in IndexedDB

#### **4b. Register.jsx**
**Location**: `frontend/src/components/authentication/Register.jsx`

**Key Responsibilities:**
- Multi-step user registration with validation
- Username and email availability checking (debounced)
- Password strength validation (8+ chars, uppercase, lowercase, number, special char)
- **Security object generation** (salt, recovery vault, vault IV)
- Master key derivation during registration
- Recovery key generation and download modal

**Critical Security Functions:**
- Generates random salt (12 bytes)
- Derives master key: PBKDF2(password, salt, 100,000 iterations, SHA-256)
- Creates recovery key (AES-256-GCM, 256 bits)
- Wraps recovery key with master key
- Stores security object in user profile

#### **4c. AuthFlowManager.jsx**
**Location**: `frontend/src/components/authentication/AuthFlowManager.jsx`

**Key Responsibilities:**
- Manages multi-step authentication flows
- Coordinates Login → OTP Verification → Vault flow
- Coordinates Password Reset: Email → OTP → Reset Password → Success
- Hash-based routing for step navigation (`#verify-identity`, `#forgot-password`, etc.)
- Shared state management between authentication steps

**Dependencies:**
- `Login.jsx`
- `VerifyOtpStep.jsx`
- `EmailStep.jsx`
- `ResetPassword.jsx`
- `ResetSuccessStep.jsx`
- `useHashRoute` hook

**Impact if Removed:**
- Users cannot register new accounts
- Users cannot log in
- No password reset functionality
- Application would be inaccessible

---

### **5. Encryption Core** - Security Foundation
**Components**: `genMasterKey.js`, `fileEncryption.js`, `dbStorage.js`

**Why it's a Pillar:**
- Provides **client-side encryption** - the core security feature
- Ensures files are encrypted before leaving the browser
- Manages cryptographic key operations
- Enables zero-knowledge architecture (server never sees plaintext)

#### **5a. genMasterKey.js**
**Location**: `frontend/src/utils/megaHelpers/genMasterKey.js`

**Key Responsibilities:**
- Derives master key from user password using PBKDF2
- Algorithm: PBKDF2 with SHA-256, 100,000 iterations
- Output: AES-256-GCM key for file encryption/decryption
- Used during registration and login

**Critical Function:**
```javascript
deriveMasterKey(userPassword, salt)
  → Returns: CryptoKey (AES-256-GCM, 256 bits)
```

**Security Parameters:**
- Hash: SHA-256
- Iterations: 100,000 (high security)
- Key Length: 256 bits
- Algorithm: AES-GCM

#### **5b. fileEncryption.js**
**Location**: `frontend/src/utils/megaHelpers/fileEncryption.js`

**Key Responsibilities:**
- Encrypts files before upload using AES-256-GCM
- Generates unique file key for each file
- Wraps file key with master key (key wrapping)
- Creates initialization vector (IV) for each encryption

**Critical Function:**
```javascript
encryptFile(file, masterKey)
  → Returns: { encryptedData, wrappedKey, iv }
```

**Encryption Process:**
1. Generate random file key (AES-256-GCM, 256 bits)
2. Generate random IV (12 bytes)
3. Encrypt file data with file key
4. Wrap file key with master key
5. Return encrypted data, wrapped key, and IV

#### **5c. dbStorage.js**
**Location**: `frontend/src/utils/megaHelpers/dbStorage.js`

**Key Responsibilities:**
- Stores master key securely in browser (IndexedDB)
- Retrieves master key for encryption/decryption operations
- Manages IndexedDB database: `DigiVault_Security`
- Object store: `keys` with key: `'master_key'`

**Critical Functions:**
- `deriveAndStoreMasterKey(userPassword, salt)`: Derives and stores master key
- `getMasterKey()`: Retrieves stored master key from IndexedDB

**Security Features:**
- Master key never leaves the browser
- Stored in IndexedDB (browser-only storage)
- Not accessible to server or other websites
- Persists across browser sessions

**Dependencies:**
- IndexedDB (idb library)
- `genMasterKey.js` for key derivation
- Web Crypto API

**Impact if Removed:**
- Files would be uploaded unencrypted
- No client-side security
- Server would see plaintext files
- Zero-knowledge architecture would be broken

---

### **6. Backend Authentication Controllers** - Server-Side Security
**Components**: `loginController.js`, `registerController.js`, `verifyController.js`, `jwtService.js`, `requireAuth.js`

**Why it's a Pillar:**
- Validates user credentials on the server
- Generates and manages JWT tokens
- Implements OTP-based multi-factor authentication
- Protects API endpoints from unauthorized access

#### **6a. loginController.js**
**Location**: `backend/src/controllers/auth/loginController.js`

**Key Responsibilities:**
- Validates user email and password
- Checks for valid refresh token in cookies
- Generates OTP if refresh token is invalid/expired
- Sends OTP email via Nodemailer
- Returns authentication status and salt for master key derivation

**Critical Logic:**
- If refresh token valid → Skip OTP, return access token
- If refresh token invalid → Generate OTP, send email, require verification

#### **6b. registerController.js**
**Location**: `backend/src/controllers/auth/registerController.js`

**Key Responsibilities:**
- Validates registration data (username, email, password, security object)
- Checks username and email uniqueness
- Hashes password with bcrypt (10 salt rounds)
- Creates user in MongoDB with security object (salt, recoveryVault, vaultIv)
- Provisions MEGA storage space for user

**Critical Security:**
- Password hashing: bcrypt with 10 salt rounds
- Stores security object (salt, recoveryVault, vaultIv) in user profile
- Normalizes username and email (lowercase, trimmed)

#### **6c. verifyController.js**
**Location**: `backend/src/controllers/auth/verifyController.js`

**Key Responsibilities:**
- Validates OTP for login/registration
- Checks OTP expiration time
- Generates JWT access token and refresh token
- Sets refresh token as httpOnly cookie (7 days)
- Clears OTP after successful verification

**Token Generation:**
- Access Token: 15 minutes expiration, contains `{sub: email, pwd: passwordStamp, id: userId}`
- Refresh Token: 7 days expiration, httpOnly cookie, contains `{sub: email, jti: UUID}`

#### **6d. jwtService.js**
**Location**: `backend/src/utils/jwtService.js`

**Key Responsibilities:**
- Generates JWT access tokens
- Generates JWT refresh tokens with unique JTI (JWT ID)
- Verifies token signatures
- Manages token expiration

**Critical Functions:**
- `generateToken(userId, pwd, userDBId)`: Creates access token (15m expiry)
- `generateRefreshToken(userId)`: Creates refresh token (7d expiry) with UUID
- `verifyToken(token, secret)`: Validates token signature

#### **6e. requireAuth.js**
**Location**: `backend/src/middleware/requireAuth.js`

**Key Responsibilities:**
- Middleware that protects API endpoints
- Validates JWT access token from Authorization header
- Attaches user info to request object (`req.user`)
- Returns 401/403 if token is invalid or missing

**Security Features:**
- Checks for `Bearer` token in Authorization header
- Verifies token signature using JWT_SECRET
- Prevents unauthorized API access

**Dependencies:**
- jsonwebtoken library
- JWT_SECRET environment variable

**Impact if Removed:**
- API endpoints would be unprotected
- Anyone could access user files
- No server-side authentication
- Security would be compromised

---

### **7. Backend File Controllers** - File Management Core
**Components**: `fileController.js`, `streamController.js`, `dashboardController.js`

**Why it's a Pillar:**
- Handles all file operations (upload, download, stream)
- Manages file metadata in MongoDB
- Integrates with MEGA cloud storage
- Provides storage statistics and file listings

#### **7a. fileController.js**
**Location**: `backend/src/controllers/files/fileController.js`

**Key Responsibilities:**
- Receives encrypted file uploads via Busboy (streaming)
- Parses multipart/form-data (encrypted file, wrapped key, metadata)
- Connects to MEGA cloud storage
- Streams encrypted file to MEGA (never sees plaintext)
- Stores file metadata in MongoDB (name, size, type, MEGA link, user)
- Handles file organization by section (Documents, Images, Audio, Videos)

**Critical Process:**
1. Receive encrypted file stream
2. Parse metadata (originalName, mimeType, size, sectionType)
3. Get user's MEGA section node ID
4. Stream encrypted file to MEGA
5. Store file metadata in MongoDB with encrypted MEGA link

**Dependencies:**
- Busboy for file streaming
- MEGA API (megajs)
- MongoDB (File model)
- User model (for MEGA storage info)

#### **7b. streamController.js**
**Location**: `backend/src/controllers/files/streamController.js`

**Key Responsibilities:**
- Retrieves file metadata from MongoDB
- Validates file ownership
- Connects to MEGA and streams encrypted file to client
- Sets proper HTTP headers (Content-Type, Content-Length)
- Never decrypts files (client-side decryption only)

**Critical Process:**
1. Find file in MongoDB by ID
2. Verify file belongs to authenticated user
3. Get encrypted MEGA link
4. Connect to MEGA and stream file
5. Pipe MEGA stream to HTTP response

#### **7c. dashboardController.js**
**Location**: `backend/src/controllers/files/dashboardController.js`

**Key Responsibilities:**
- Aggregates storage statistics (total size, file counts)
- Calculates storage usage by section
- Provides recent files list
- Returns dashboard data for UI display

**Impact if Removed:**
- Files couldn't be uploaded
- Files couldn't be downloaded
- No file management functionality
- Application would be non-functional

---

### **8. Database Models** - Data Foundation
**Components**: `userModel.js`, `file.js`

**Why it's a Pillar:**
- Defines the data structure for all application data
- Implements data validation and constraints
- Handles password hashing and security
- Provides the foundation for all database operations

#### **8a. userModel.js**
**Location**: `backend/src/models/userModel.js`

**Key Responsibilities:**
- Defines user schema with Mongoose
- Implements password hashing (bcrypt, 10 salt rounds) via pre-save hook
- Stores security object (salt, recoveryVault, vaultIv)
- Manages MEGA storage configuration (rootNodeId, sectionNodeIds)
- Handles OTP storage and expiration
- Provides password matching method (`matchPassword`)

**Schema Structure:**
```javascript
{
  username: String (unique, normalized),
  email: String (unique, lowercase, trimmed),
  password: String (hashed with bcrypt),
  security: {
    salt: [Number],
    recoveryVault: [Number],
    vaultIv: [Number]
  },
  megaStorage: {
    uuid: String,
    rootNodeId: String,
    sectionNodeIds: Map<String, String>
  },
  otp: String,
  otpExpires: Date
}
```

**Security Features:**
- Password hashing before save (bcrypt, 10 salt rounds)
- Email normalization (lowercase, trimmed)
- Username normalization (lowercase)
- OTP expiration handling

#### **8b. file.js**
**Location**: `backend/src/models/file.js`

**Key Responsibilities:**
- Defines file metadata schema
- Links files to users via ObjectId reference
- Stores file information (name, originalName, mimeType, size, type, url)
- Indexes user field for efficient queries

**Schema Structure:**
```javascript
{
  user: ObjectId (ref: 'User', indexed),
  name: String (encrypted filename),
  originalName: String,
  mimeType: String,
  size: Number,
  fileType: String (enum: ['image', 'video', 'document', 'audio', 'private']),
  url: String (MEGA link),
  createdAt: Date
}
```

**Dependencies:**
- Mongoose ODM
- MongoDB database

**Impact if Removed:**
- No data structure for users
- No data structure for files
- Database operations would fail
- Application couldn't store or retrieve data

---

## 🔗 Pillar Dependencies & Interactions

### **Authentication Flow (Pillars 4, 6, 8)**
```
User → Login.jsx → loginController.js → userModel.js
  ↓
OTP Verification → verifyController.js → jwtService.js
  ↓
Token Storage → ProtectedRoute.jsx → VaultLayout.jsx
```

### **File Upload Flow (Pillars 5, 7, 8)**
```
User → UploadFileModal → fileEncryption.js → genMasterKey.js → dbStorage.js
  ↓
Backend → fileController.js → MEGA Storage → file.js (MongoDB)
```

### **Routing & Access Control (Pillars 1, 2, 3)**
```
Router.jsx → ProtectedRoute.jsx → VaultLayout.jsx → Section Components
```

---

## 📊 Pillar Importance Matrix

| Pillar | Criticality | Dependencies | Impact if Broken |
|--------|-----------|--------------|------------------|
| Router.jsx | ⭐⭐⭐⭐⭐ | React Router | No navigation possible |
| ProtectedRoute.jsx | ⭐⭐⭐⭐⭐ | Router, Auth | All routes unprotected |
| VaultLayout.jsx | ⭐⭐⭐⭐ | Router, ProtectedRoute | No authenticated UI |
| Authentication System | ⭐⭐⭐⭐⭐ | Backend Auth | No user access |
| Encryption Core | ⭐⭐⭐⭐⭐ | Web Crypto API | No security |
| Backend Auth Controllers | ⭐⭐⭐⭐⭐ | JWT, MongoDB | No server security |
| Backend File Controllers | ⭐⭐⭐⭐⭐ | MEGA, MongoDB | No file operations |
| Database Models | ⭐⭐⭐⭐⭐ | MongoDB | No data storage |

---

## 🎯 Summary

These **8 pillars** form the complete foundation of DigiVault:

1. **Router.jsx** - Navigation structure
2. **ProtectedRoute.jsx** - Security barrier
3. **VaultLayout.jsx** - Authenticated UI foundation
4. **Authentication System** - User access control
5. **Encryption Core** - Client-side security
6. **Backend Auth Controllers** - Server-side security
7. **Backend File Controllers** - File management
8. **Database Models** - Data foundation

**Without any of these pillars, the application would be non-functional or insecure.** They work together to create a secure, encrypted cloud storage platform with multi-factor authentication and comprehensive file management.





