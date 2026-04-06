# DigiVault - Complete Project Documentation

## 📋 Project Overview

**DigiVault** is a secure cloud storage platform that provides client-side encryption, multi-factor authentication (OTP), and comprehensive file management. The application ensures that files are encrypted on the client-side before upload, meaning the server never sees unencrypted data. Files are stored on MEGA cloud storage, while metadata is stored in MongoDB.

### Key Features:
- **Client-Side Encryption**: AES-256-GCM encryption before upload
- **Multi-Factor Authentication**: OTP-based verification for login and registration
- **Secure Key Management**: Master key derived from user password using PBKDF2
- **Recovery Key System**: Encrypted recovery vault for account recovery
- **File Type Organization**: Automatic categorization (Documents, Images, Audio, Videos, Private)
- **Storage Management**: Real-time storage quota tracking and display
- **Protected Routes**: JWT-based authentication with refresh token support

---

## 🏗️ Architecture

### Technology Stack

**Frontend:**
- React 19 with Vite
- React Router DOM v6 (nested routes)
- Tailwind CSS for styling
- Axios for API calls
- IndexedDB (idb) for client-side key storage
- Web Crypto API for encryption

**Backend:**
- Node.js with Express.js
- MongoDB with Mongoose
- MEGA API for cloud storage
- JWT for authentication
- bcryptjs for password hashing
- Nodemailer for email (OTP)
- Busboy for file streaming

---

## 📁 Component Structure & Descriptions

### **Public Components** (Unauthenticated Routes)

#### 1. **Home.jsx** (`/components/home/Home.jsx`)
- **Purpose**: Landing page with hero section and feature showcase
- **Features**: 
  - Hero section with animated text
  - Feature cards highlighting security features
  - Call-to-action buttons for registration/login
- **Dependencies**: `FeatureCard.jsx`, `TypeEffect.jsx`

#### 2. **Login.jsx** (`/components/authentication/Login.jsx`)
- **Purpose**: User login form
- **Features**:
  - Email and password input fields
  - Password visibility toggle (eye icon)
  - Form validation
  - Enter key support for form submission
  - OTP requirement check (skips if valid refresh token exists)
  - Master key derivation and storage after successful login
- **Workflow**: 
  - Validates credentials → Sends to backend
  - If OTP required → Navigates to OTP verification
  - If refresh token valid → Directly navigates to vault

#### 3. **Register.jsx** (`/components/authentication/Register.jsx`)
- **Purpose**: User registration form with multi-step validation
- **Features**:
  - Username and email availability checking (debounced)
  - Password strength validation with visual rules
  - Password confirmation matching
  - Security object generation (salt, recovery vault, vault IV)
  - Master key derivation during registration
  - Recovery key generation and download modal
- **Security Generation**:
  - Generates random salt (12 bytes)
  - Derives master key from password + salt (PBKDF2, 100,000 iterations)
  - Creates recovery key (AES-256-GCM)
  - Wraps recovery key with master key
  - Stores security object in user profile

#### 4. **AuthFlowManager.jsx** (`/components/authentication/AuthFlowManager.jsx`)
- **Purpose**: Manages multi-step authentication flows
- **Features**:
  - Login flow: Login → OTP Verification → Vault
  - Password reset flow: Email → OTP → Reset Password → Success
  - Hash-based routing for step navigation
  - Shared state management between steps
- **Steps**:
  - `#verify-identity`: OTP verification
  - `#forgot-password`: Email input for password reset
  - `#reset-password`: New password input
  - `#success`: Success confirmation

#### 5. **PublicLayout.jsx** (`/components/layouts/PublicLayout.jsx`)
- **Purpose**: Layout wrapper for public pages
- **Features**: Navbar, consistent styling for home/login/register pages

---

### **Protected Components** (Authenticated Routes)

#### 6. **VaultLayout.jsx** (`/components/VaultLayout.jsx`)
- **Purpose**: Main layout for authenticated users
- **Features**:
  - Grid layout: Navigation panel (320px) + Main content area
  - `NavigationPanel` (left sidebar)
  - `VaultHeader` (user info)
  - `SearchBar` (global search)
  - `<Outlet />` for nested route rendering
  - Smooth scroll-to-top on route change
  - Section transition animations
- **Route Structure**: Parent route for `/vault/*` paths

#### 7. **NavigationPanel.jsx** (`/components/NavigationPanel.jsx`)
- **Purpose**: Sidebar navigation for vault sections
- **Features**:
  - Active route highlighting using `useLocation`
  - Smooth hover effects covering full width
  - Icons for each section (Dashboard, Documents, Images, Audio, Videos)
  - React Router `Link` components for navigation

#### 8. **Dashboard.jsx** (`/components/Dashboard.jsx`)
- **Purpose**: Main dashboard showing storage overview
- **Features**:
  - `DiskStorageDisplay`: Hero card with quick actions (Upload, New Folder)
  - `StorageDisplay` cards: Storage usage for each section (Documents, Images, Audio, Videos, Private, Trash)
  - `RecentFiles`: Displays recently accessed files
  - Upload file button
- **Route**: `/vault` (index route)

#### 9. **DocumentsSection.jsx** (`/components/DocumentsSection.jsx`)
- **Purpose**: Documents file management section
- **Features**:
  - `SectionHeader`: Title, file/folder counts, action buttons
  - `CreateFolderModel`: Modal for creating new folders
  - `UploadFileModal`: Modal for file uploads
  - `EmptySectionContent`: Empty state display
- **Route**: `/vault/documents`

#### 10. **ImagesSection.jsx** (`/components/ImagesSection.jsx`)
- **Purpose**: Images file management section
- **Route**: `/vault/images`

#### 11. **AudioSection.jsx** (`/components/AudioSection.jsx`)
- **Purpose**: Audio files management section
- **Route**: `/vault/audio`

#### 12. **VideosSection.jsx** (`/components/VideosSection.jsx`)
- **Purpose**: Video files management section
- **Route**: `/vault/videos`

---

### **Shared Components**

#### 13. **StorageDisplay.jsx** (`/components/shared/StorageDisplay.jsx`)
- **Purpose**: Reusable card component for displaying storage section info
- **Features**:
  - Animated top border gradient (spreads from center to ends)
  - Transparent gradient background matching border colors
  - Icon, section name, and storage percentage display
- **Props**: `icon`, `section`, `storage`, `borderStart`, `borderEnd`, `color`

#### 14. **DiskStorageDisplay.jsx** (`/components/shared/DiskStorageDisplay.jsx`)
- **Purpose**: Hero card for quick actions and overall storage display
- **Features**:
  - Blue-purple gradient background
  - Curved gradient shapes (decorative overlays)
  - Upload and New Folder action buttons
  - Overall storage statistics

#### 15. **ModalContainer.jsx** (`/components/shared/ModalContainer.jsx`)
- **Purpose**: Reusable modal wrapper with consistent styling and animations
- **Features**:
  - Backdrop blur effect
  - Fade-in animation
  - Scrollable content support
  - Customizable max-height
  - Click-outside-to-close functionality

#### 16. **CreateFolderModel.jsx** (`/components/shared/CreateFolderModel.jsx`)
- **Purpose**: Modal for creating new folders
- **Features**:
  - Rendered using `createPortal` at `document.body`
  - Scroll prevention when active
  - Input field with folder icon
  - Create and Cancel buttons
  - Uses `ModalContainer` for consistent styling

#### 17. **UploadFileModal.jsx** (`/components/shared/UploadFileModal.jsx`)
- **Purpose**: Modal for uploading files with encryption
- **Features**:
  - File selection (drag & drop or click)
  - File type detection using magic numbers
  - Client-side encryption before upload
  - Upload progress tracking (0-100%)
  - Multi-stage progress: File detection → Encryption → Upload → Complete
  - Uses `ModalContainer` wrapper

#### 18. **SectionHeader.jsx** (`/components/shared/SectionHeader.jsx`)
- **Purpose**: Header component for file sections
- **Features**: Section icon, title, file/folder counts, action buttons (New Folder, Upload File)

#### 19. **RecentFiles.jsx** (`/components/shared/RecentFiles.jsx`)
- **Purpose**: Displays recently accessed files
- **Features**: File list with icons, names, and timestamps

#### 20. **FileListItem.jsx** (`/components/shared/FileListItem.jsx`)
- **Purpose**: Individual file item in lists
- **Features**: File icon, name, size, date, action buttons

#### 21. **EmptySectionContent.jsx** (`/components/shared/EmptySectionContent.jsx`)
- **Purpose**: Empty state display when no files/folders exist
- **Features**: Icon, message, call-to-action

#### 22. **VaultHeader.jsx** (`/components/shared/VaultHeader.jsx`)
- **Purpose**: Header displaying user information
- **Features**: User name, avatar, profile settings

#### 23. **SearchBar.jsx** (`/components/shared/SearchBar.jsx`)
- **Purpose**: Global search functionality
- **Features**: Search input with icon, real-time filtering

#### 24. **Toast.jsx** (`/components/shared/Toast.jsx`)
- **Purpose**: Toast notification component
- **Features**: Success/error messages, auto-dismiss, animations

#### 25. **ProtectedRoute.jsx** (`/components/shared/ProtectedRoute.jsx`)
- **Purpose**: Route guard for authenticated routes
- **Features**:
  - Checks for access token in localStorage
  - Attempts token refresh if invalid
  - Redirects to login if unauthenticated
  - Loading state during authentication check

#### 26. **RecoveryKeyDownloadModal.jsx** (`/components/shared/RecoveryKeyDownloadModal.jsx`)
- **Purpose**: Modal for downloading recovery key after registration
- **Features**: Recovery key display, download button, security warnings

---

### **Hooks**

#### 27. **useUser.js** (`/components/hooks/useUser.js`)
- **Purpose**: Custom hook for fetching and managing user data
- **Returns**: `{ user, loading, error }`

#### 28. **useAuthLoader.js** (`/components/hooks/useAuthLoader.js`)
- **Purpose**: Custom hook for authentication loading state
- **Returns**: Loader start/stop functions

#### 29. **useEmailAvailability.js** (`/components/hooks/useEmailAvailability.js`)
- **Purpose**: Custom hook for checking email availability
- **Features**: Debounced API calls, availability status

#### 30. **useUsernameAvailability.js** (`/components/hooks/useUsernameAvailability.js`)
- **Purpose**: Custom hook for checking username availability
- **Features**: Debounced API calls, availability status

#### 31. **useHashRoute.js** (`/components/hooks/useHashRoute.js`)
- **Purpose**: Custom hook for hash-based routing
- **Features**: Step navigation, hash change detection

---

### **Utilities**

#### 32. **fileEncryption.js** (`/utils/megaHelpers/fileEncryption.js`)
- **Purpose**: Client-side file encryption utilities
- **Functions**:
  - `encryptFile(file, masterKey)`: Encrypts file using AES-256-GCM
    - Generates unique file key
    - Encrypts file data with file key
    - Wraps file key with master key
    - Returns: `{ encryptedData, wrappedKey, iv }`

#### 33. **genMasterKey.js** (`/utils/megaHelpers/genMasterKey.js`)
- **Purpose**: Master key derivation from user password
- **Functions**:
  - `deriveMasterKey(userPassword, salt)`: Derives master key using PBKDF2
    - Algorithm: PBKDF2 with SHA-256
    - Iterations: 100,000
    - Output: AES-256-GCM key

#### 34. **dbStorage.js** (`/utils/megaHelpers/dbStorage.js`)
- **Purpose**: IndexedDB storage for master key
- **Functions**:
  - `deriveAndStoreMasterKey(userPassword, salt)`: Derives and stores master key
  - `getMasterKey()`: Retrieves stored master key
- **Database**: `DigiVault_Security` (IndexedDB)
- **Store**: `keys` (object store)

#### 35. **fileTypeDetection.js** (`/utils/fileTypeDetection.js`)
- **Purpose**: Detects file type using magic numbers
- **Features**: Supports Documents, Images, Audio, Videos

#### 36. **axiosInstance.js** (`/utils/axiosInstance.js`)
- **Purpose**: Configured Axios instance with base URL and interceptors

---

## 🔐 Authentication Workflow

### **1. Registration Flow**

```
User Input (Register.jsx)
    ↓
1. Username/Email Availability Check (debounced)
    ↓
2. Password Validation (8+ chars, uppercase, lowercase, number, special char)
    ↓
3. Security Object Generation:
   - Generate random salt (12 bytes)
   - Derive master key: PBKDF2(password, salt, 100,000 iterations, SHA-256)
   - Generate recovery key (AES-256-GCM, 256 bits)
   - Generate vault IV (12 bytes)
   - Wrap recovery key with master key
   - Create security object: { salt, recoveryVault, vaultIv }
    ↓
4. API Call: POST /api/users/register
   - Payload: { username, email, password, security }
   - Backend validates and creates user
   - Password hashed with bcrypt (10 salt rounds)
    ↓
5. OTP Email Sent (if required)
    ↓
6. Recovery Key Download Modal
   - User downloads recovery key
   - Stored in sessionStorage for persistence
    ↓
7. Navigate to Login
```

### **2. Login Flow**

```
User Input (Login.jsx)
    ↓
1. Form Validation
    ↓
2. API Call: POST /api/users/login
   - Payload: { email, password }
   - Backend validates credentials
   - Checks for valid refresh token in cookies
    ↓
3a. If refresh token valid:
    - Returns: { token, salt, requireOTP: false }
    - Derive master key from password + salt
    - Store master key in IndexedDB
    - Store access token in localStorage
    - Navigate to /vault
    ↓
3b. If refresh token invalid/expired:
    - Generate OTP
    - Send OTP email
    - Returns: { requireOTP: true }
    - Navigate to OTP verification (#verify-identity)
    ↓
4. OTP Verification (VerifyOtpStep.jsx)
   - User enters OTP
   - API Call: POST /api/users/verify
   - Backend validates OTP
   - Returns: { token, _id, email }
   - Set refresh token cookie (httpOnly, 7 days)
   - Store access token in localStorage
   - Derive and store master key
   - Navigate to /vault
```

### **3. Password Reset Flow**

```
User clicks "Forgot Password" (AuthFlowManager.jsx)
    ↓
1. Email Input (EmailStep.jsx)
   - API Call: POST /api/users/forgot-password-otp
   - Generate and send OTP email
    ↓
2. OTP Verification (VerifyOtpStep.jsx)
   - User enters OTP
   - API Call: POST /api/users/verify-forgot-password-otp
   - Backend validates OTP
    ↓
3. Reset Password (ResetPassword.jsx)
   - User enters new password
   - Password validation
   - API Call: POST /api/users/reset-password
   - Backend updates password (hashed with bcrypt)
    ↓
4. Success (ResetSuccessStep.jsx)
   - Navigate to login
```

### **4. Token Management**

- **Access Token**: Stored in `localStorage`, short-lived, sent in `Authorization` header
- **Refresh Token**: Stored in httpOnly cookie, 7-day expiration, used to refresh access token
- **Token Refresh**: Automatic refresh on protected route access if access token invalid
- **Token Validation**: Backend middleware (`tokenCheck.js`, `requireAuth.js`) validates JWT tokens

---

## 🔒 Encryption Workflow

### **1. Master Key Derivation (Registration/Login)**

```
User Password (string)
    ↓
TextEncoder → UTF-8 bytes
    ↓
PBKDF2 Derivation:
  - Algorithm: PBKDF2
  - Hash: SHA-256
  - Iterations: 100,000
  - Salt: Random 12 bytes (generated during registration)
  - Output: AES-256-GCM key (master key)
    ↓
Store in IndexedDB:
  - Database: DigiVault_Security
  - Store: keys
  - Key: 'master_key'
  - Value: CryptoKey object
```

### **2. Recovery Key Generation (Registration Only)**

```
Random Generation:
  - Algorithm: AES-GCM
  - Length: 256 bits
  - Usages: wrapKey, unwrapKey
    ↓
Wrap with Master Key:
  - Algorithm: AES-GCM
  - IV: Random 12 bytes (vaultIv)
  - Input: Recovery key (raw)
  - Output: Wrapped recovery key (recoveryVault)
    ↓
Store in User Model:
  - security.recoveryVault: Array of bytes
  - security.vaultIv: Array of bytes
  - security.salt: Array of bytes
```

### **3. File Encryption (Upload)**

```
User Selects File (UploadFileModal.jsx)
    ↓
1. File Type Detection
   - Read magic numbers
   - Determine section (Documents/Images/Audio/Videos)
    ↓
2. Get Master Key
   - Retrieve from IndexedDB
    ↓
3. Generate File Key
   - Algorithm: AES-GCM
   - Length: 256 bits
   - Random generation
    ↓
4. Encrypt File Data
   - Algorithm: AES-GCM
   - Key: File key
   - IV: Random 12 bytes
   - Input: File buffer (ArrayBuffer)
   - Output: Encrypted data (ArrayBuffer)
    ↓
5. Wrap File Key
   - Algorithm: AES-GCM
   - Key: Master key
   - IV: Same as file encryption IV
   - Input: File key (raw)
   - Output: Wrapped key (ArrayBuffer)
    ↓
6. Prepare Upload
   - encryptedData: Blob (application/octet-stream)
   - wrappedKey: Blob (application/octet-stream)
   - iv: Array of numbers
   - metadata: { originalName, mimeType, size, sectionType, ... }
    ↓
7. Upload to Backend
   - POST /api/files/upload
   - FormData with encrypted file and metadata
   - Backend streams to MEGA
   - Backend stores metadata in MongoDB
```

### **4. File Decryption (Download)**

```
User Requests File Download
    ↓
1. API Call: GET /api/files/stream/:id
   - Backend validates JWT token
   - Finds file in MongoDB
   - Retrieves encrypted MEGA link
   - Decrypts MEGA link (if needed)
   - Streams file from MEGA
    ↓
2. Frontend Receives Encrypted File
   - Get master key from IndexedDB
   - Unwrap file key using master key
   - Decrypt file data using file key
   - Display/download decrypted file
```

### **5. Security Architecture**

**Client-Side:**
- Master key never leaves the browser (stored in IndexedDB)
- Files encrypted before upload
- File keys wrapped with master key
- Recovery key wrapped with master key

**Server-Side:**
- Passwords hashed with bcrypt (10 salt rounds)
- MEGA file links encrypted (if implemented)
- JWT tokens for authentication
- OTP for multi-factor authentication

**Key Storage:**
- Master key: IndexedDB (browser only)
- Recovery key: Encrypted in MongoDB (wrapped with master key)
- File keys: Encrypted in MongoDB (wrapped with master key)
- Salt: Stored in MongoDB (public, used with password to derive master key)

---

## 🔄 Data Flow

### **File Upload Flow**

```
Frontend (UploadFileModal.jsx)
    ↓
1. File Selection
    ↓
2. File Type Detection (magic numbers)
    ↓
3. Client-Side Encryption:
   - Get master key from IndexedDB
   - Generate file key
   - Encrypt file with file key
   - Wrap file key with master key
    ↓
4. FormData Preparation:
   - encryptedData (Blob)
   - wrappedKey (Blob)
   - iv (Array)
   - metadata (JSON string)
    ↓
Backend (fileController.js)
    ↓
5. Receive Stream (Busboy)
    ↓
6. Parse Metadata
    ↓
7. Connect to MEGA Storage
    ↓
8. Stream Encrypted File to MEGA
    ↓
9. Store File Metadata in MongoDB:
   - user (ObjectId)
   - name (encrypted filename)
   - originalName
   - mimeType
   - size
   - fileType (section)
   - url (MEGA link)
    ↓
10. Return Success Response
```

### **File Download Flow**

```
Frontend (File Download Request)
    ↓
1. API Call: GET /api/files/stream/:id
   - Authorization header with JWT token
    ↓
Backend (streamController.js)
    ↓
2. Validate JWT Token
    ↓
3. Find File in MongoDB
    ↓
4. Verify File Ownership
    ↓
5. Decrypt MEGA Link (if encrypted)
    ↓
6. Connect to MEGA
    ↓
7. Stream File to Client
   - Set Content-Type header
   - Set Content-Length header
   - Pipe MEGA stream to response
    ↓
Frontend
    ↓
8. Receive Encrypted File Stream
    ↓
9. Get Master Key from IndexedDB
    ↓
10. Decrypt File:
    - Unwrap file key using master key
    - Decrypt file data using file key
    ↓
11. Display/Download Decrypted File
```

---

## 🗄️ Database Models

### **User Model** (`backend/src/models/userModel.js`)

```javascript
{
  username: String (required, unique, normalized to lowercase),
  email: String (required, unique, lowercase, trimmed),
  password: String (required, hashed with bcrypt, 10 salt rounds),
  security: {
    salt: [Number] (required, 12 bytes),
    recoveryVault: [Number] (required, wrapped recovery key),
    vaultIv: [Number] (required, 12 bytes)
  },
  megaStorage: {
    uuid: String (unique, sparse),
    rootNodeId: String,
    sectionNodeIds: Map<String, String> (section type → MEGA node ID)
  },
  otp: String (temporary, for verification),
  otpExpires: Date (temporary, expiration time),
  timestamps: true (createdAt, updatedAt)
}
```

### **File Model** (`backend/src/models/file.js`)

```javascript
{
  user: ObjectId (required, ref: 'User', indexed),
  name: String (required, encrypted filename),
  originalName: String (required, original filename),
  mimeType: String (required, e.g., 'image/png'),
  size: Number (required, bytes),
  fileType: String (required, enum: ['image', 'video', 'document', 'audio', 'private']),
  url: String (required, MEGA file link, may be encrypted),
  createdAt: Date (default: Date.now)
}
```

---

## 🛣️ Routing Structure

### **Public Routes** (`/`)

- `/` → `Home.jsx` (Landing page)
- `/login` → `AuthFlowManager.jsx` (Login + OTP flows)
- `/register` → `Register.jsx` (Registration form)

### **Protected Routes** (`/vault`)

- `/vault` → `Dashboard.jsx` (Index route, storage overview)
- `/vault/documents` → `DocumentsSection.jsx`
- `/vault/images` → `ImagesSection.jsx`
- `/vault/audio` → `AudioSection.jsx`
- `/vault/videos` → `VideosSection.jsx`

**Layout**: All `/vault/*` routes are wrapped in `VaultLayout.jsx` which provides:
- Navigation panel (left sidebar)
- Vault header (user info)
- Search bar
- Scrollable content area with `<Outlet />`

---

## 🔧 Backend API Endpoints

### **Authentication Routes** (`/api/users`)

- `POST /api/users/register` - User registration
- `POST /api/users/login` - User login
- `POST /api/users/verify` - OTP verification
- `POST /api/users/resend-otp` - Resend OTP
- `POST /api/users/forgot-password-otp` - Request password reset OTP
- `POST /api/users/verify-forgot-password-otp` - Verify password reset OTP
- `POST /api/users/reset-password` - Reset password
- `POST /api/users/refreshToken` - Refresh access token
- `GET /api/users/current` - Get current user info
- `GET /api/users/check-username/:username` - Check username availability
- `GET /api/users/check-email/:email` - Check email availability

### **File Routes** (`/api/files`)

- `POST /api/files/upload` - Upload encrypted file (multipart/form-data)
- `GET /api/files/stream/:id` - Stream/download file
- `GET /api/files/dashboard` - Get dashboard data (storage stats, file counts)
- `DELETE /api/files/:id` - Delete file
- `GET /api/files` - List user files (with filters)

---

## 🔐 Security Features

1. **Client-Side Encryption**: Files encrypted before upload, server never sees plaintext
2. **Master Key Derivation**: PBKDF2 with 100,000 iterations, SHA-256
3. **Key Wrapping**: File keys and recovery keys wrapped with master key
4. **Password Hashing**: bcrypt with 10 salt rounds
5. **Multi-Factor Authentication**: OTP via email
6. **JWT Tokens**: Access token (short-lived) + Refresh token (httpOnly cookie)
7. **Rate Limiting**: Login attempt limiting (DoS protection)
8. **Input Validation**: Server-side validation for all inputs
9. **CORS**: Configured for frontend origin only
10. **Secure Cookies**: httpOnly, Secure (production), SameSite: Strict

---

## 📝 Environment Variables

### **Backend** (`.env`)

```env
MONGO_URI=mongodb://localhost:27017/digivault
JWT_SECRET=your_jwt_secret_key
JWT_REFRESH_SECRET=your_refresh_token_secret
MEGA_EMAIL=your_mega_email
MEGA_PASSWORD=your_mega_password
EMAIL_USER=your_email@gmail.com
EMAIL_PASS=your_email_app_password
SERVER_SECRET=your_server_secret_for_passkey_encryption
NODE_ENV=development
PORT=5000
```

### **Frontend**

- API Base URL: `http://localhost:5000` (configured in `axiosInstance.js`)

---

## 🚀 Getting Started

### **Backend Setup**

```bash
cd backend
npm install
# Create .env file with required variables
npm start
```

### **Frontend Setup**

```bash
cd frontend
npm install
npm run dev
```

---

## 📊 Key Algorithms & Standards

- **Encryption**: AES-256-GCM
- **Key Derivation**: PBKDF2 (100,000 iterations, SHA-256)
- **Password Hashing**: bcrypt (10 salt rounds)
- **Token**: JWT (HS256)
- **Key Storage**: IndexedDB (browser), MongoDB (encrypted)
- **File Storage**: MEGA Cloud Storage API

---

This documentation provides a comprehensive overview of the DigiVault project, covering all components, workflows, and security implementations as currently implemented in the codebase.






