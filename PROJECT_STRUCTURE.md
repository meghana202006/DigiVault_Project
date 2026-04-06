# DigiVault - Project Structure Documentation

## 📁 Project Overview
DigiVault is a secure cloud storage platform with client-side encryption, multi-factor authentication, and comprehensive security features.

---

## 🗂️ Root Directory Structure

```
NBA-PROJECT-2/
├── backend/          # Node.js/Express Backend Server
├── frontend/         # React Frontend Application
└── README.md         # Project documentation
```

---

## 🔧 Backend Structure (`/backend`)

### Root Files
- **`server.js`** - Main entry point for the Express server, initializes database connection and middleware
- **`package.json`** - Backend dependencies and scripts
- **`package-lock.json`** - Locked dependency versions

### 📂 `/src` - Source Code Directory

#### `/config` - Configuration Files
- **`db.js`** - MongoDB database connection configuration
- **`mega.js`** - MEGA cloud storage API configuration
- **`multer.js`** - File upload middleware configuration (handles multipart/form-data)

#### `/controllers` - Business Logic Controllers

##### `/auth` - Authentication Controllers
- **`registerController.js`** - User registration, username/email availability checks
- **`loginController.js`** - User login, OTP generation, token management
- **`verifyController.js`** - OTP verification for login/registration
- **`reSendOtpController.js`** - Resend OTP functionality
- **`forgotPasswordOtp.js`** - Generate OTP for password reset
- **`verifyForgotPasswordOtp.js`** - Verify OTP for password reset flow
- **`resetPasswordCheck.js`** - Reset password after OTP verification
- **`refreshTokenController.js`** - Refresh JWT access tokens
- **`getCurrentUser.js`** - Get authenticated user information

##### `/files` - File Management Controllers
- **`fileController.js`** - File upload, download, and metadata operations
- **`dashboardController.js`** - Dashboard data aggregation (storage stats, file counts)
- **`deleteController.js`** - File deletion operations
- **`streamController.js`** - File streaming for large files

#### `/models` - Database Models (Mongoose Schemas)
- **`userModel.js`** - User schema with password hashing, OTP fields
- **`file.js`** - File metadata schema (name, size, type, encryption info)

#### `/routes` - API Route Definitions
- **`userRoutes.js`** - All user-related routes (register, login, OTP, password reset)
- **`fileRoutes.js`** - All file-related routes (upload, download, delete, list)

#### `/middleware` - Custom Middleware
- **`tokenCheck.js`** - JWT token validation middleware
- **`requireAuth.js`** - Authentication requirement middleware
- **`loginLimiter.js`** - Rate limiting for login attempts (DoS protection)

#### `/utils` - Utility Functions
- **`jwtService.js`** - JWT token generation and validation
- **`otpGenerator.js`** - OTP generation logic
- **`sendEmail.js`** - Email sending service (Nodemailer)
- **`crypto.js`** - Cryptographic utilities (AES encryption helpers)
- **`checkUsername.js`** - Username availability checking utility

---

## 🎨 Frontend Structure (`/frontend`)

### Root Files
- **`index.html`** - HTML entry point
- **`vite.config.js`** - Vite build configuration
- **`package.json`** - Frontend dependencies and scripts
- **`eslint.config.js`** - ESLint configuration
- **`README.md`** - Frontend documentation

### 📂 `/src` - Source Code Directory

#### Root Files
- **`main.jsx`** - React application entry point
- **`App.jsx`** - Main App component with router provider
- **`index.css`** - Global styles and Tailwind CSS imports

#### `/assets` - Static Assets
- **`cloud.png`** - Cloud illustration for home page
- **`folder_image.png`** - Folder icon for vault/dashboard
- **`react.svg`** - React logo

#### `/components` - React Components

##### `/animations` - Animation Components
- **`TypeEffect.jsx`** - Typing animation effect for text display

##### `/authentication` - Authentication Components
- **`Login.jsx`** - Login form component
- **`Register.jsx`** - Registration form with username/email validation
- **`AuthFlowManager.jsx`** - Manages authentication flow state
- **`/steps`** - Multi-step authentication components
  - **`EmailStep.jsx`** - Email input step for password reset
  - **`VerifyOtpStep.jsx`** - OTP verification step
  - **`ResetPassword.jsx`** - New password input step
  - **`ResetSuccessStep.jsx`** - Success confirmation step

##### `/home` - Home Page Components
- **`Home.jsx`** - Landing page with hero section and features
- **`FeatureCard.jsx`** - Reusable card component for security features

##### `/shared` - Shared/Reusable Components
- **`Navbar.jsx`** - Navigation bar component
- **`Toast.jsx`** - Toast notification component
- **`ProtectedRoute.jsx`** - Route guard for authenticated routes
- **`RuleItem.jsx`** - Password rule validation display item
- **`StorageDisplay.jsx`** - Storage usage display component
- **`ModalContainer.jsx`** - Modal wrapper component

##### `/layouts` - Layout Components
- **`PublicLayout.jsx`** - Layout wrapper for public pages (home, login, register)

##### `/Routes` - Routing Configuration
- **`Router.jsx`** - React Router configuration and route definitions

##### `/hooks` - Custom React Hooks
- **`useUser.js`** - Hook for fetching and managing user data
- **`useAuthLoader.js`** - Authentication loading state hook
- **`useHashRoute.js`** - Hash-based routing hook

##### Root Component
- **`Vault.jsx`** - Main dashboard/vault component (file management interface)

#### `/styles` - Styling Files
- **`tailwindClasses.js`** - Reusable Tailwind CSS class definitions

#### `/utils` - Utility Functions
- **`checkUsername.js`** - API utilities for checking username/email availability

---

## 🔐 Key Features by Component

### Authentication Flow
1. **Registration**: Username/email validation → OTP verification → Account creation
2. **Login**: Credentials → OTP verification → JWT tokens
3. **Password Reset**: Email → OTP → New password

### Security Features
- Client-side AES-256 encryption
- Multi-factor authentication (OTP)
- JWT-based authorization
- Rate limiting (DoS protection)
- Password strength validation

### File Management
- Encrypted file upload/download
- File metadata storage
- Storage quota management
- File streaming for large files

---

## 🛠️ Technology Stack

### Backend
- **Runtime**: Node.js
- **Framework**: Express.js
- **Database**: MongoDB (Mongoose)
- **Authentication**: JWT, bcryptjs
- **File Storage**: MEGA API, Multer
- **Email**: Nodemailer
- **Security**: Helmet, CORS, express-rate-limit

### Frontend
- **Framework**: React 19
- **Build Tool**: Vite
- **Routing**: React Router DOM
- **Styling**: Tailwind CSS
- **Icons**: Lucide React
- **HTTP Client**: Axios
- **Animations**: Custom CSS animations

---

## 📝 Environment Variables Needed

### Backend (`.env`)
```
MONGO_URI=mongodb://...
JWT_SECRET=...
JWT_REFRESH_SECRET=...
MEGA_EMAIL=...
MEGA_PASSWORD=...
EMAIL_USER=...
EMAIL_PASS=...
NODE_ENV=development
```

### Frontend
- API base URL configuration in utility files

---

## 🚀 Getting Started

### Backend
```bash
cd backend
npm install
npm start
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```

---

## 📊 Data Flow

1. **User Registration**: Frontend → Register API → OTP Email → Verification → User Created
2. **File Upload**: Frontend → Encrypt → Upload API → MEGA Storage → Metadata to DB
3. **File Download**: Frontend → Request → Decrypt → Stream to User
4. **Authentication**: Login → OTP → JWT Tokens → Protected Routes

---

## 🔒 Security Architecture

- **Client-Side Encryption**: Files encrypted before upload
- **Server-Side Validation**: Input sanitization, rate limiting
- **Token Management**: Access + Refresh token pattern
- **OTP Verification**: Time-limited one-time passwords
- **Password Hashing**: bcrypt with salt rounds

---

This structure supports a scalable, secure cloud storage platform with comprehensive authentication and file management capabilities.
























































