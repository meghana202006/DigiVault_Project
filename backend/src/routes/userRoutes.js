const express = require('express');
const router = express.Router();

const {register, checkUsername, checkEmail} = require('../controllers/auth/registerController');
const {login} = require('../controllers/auth/loginController');
const {verifyOTP} = require('../controllers/auth/verifyController');
const {reSendOTP} = require('../controllers/auth/reSendOtpController');
const {forgotPassword} = require('../controllers/auth/forgotPasswordOtp');
const {verifyForgotPasswordOTP} = require('../controllers/auth/verifyForgotPasswordOtp');
const {resetPassword} = require('../controllers/auth/resetPasswordCheck');
const {checkPasswordHistory} = require('../controllers/auth/checkPasswordHistory');
const {refreshToken} = require('../controllers/auth/refreshTokenController');
const {getCurrentUser} = require('../controllers/auth/getCurrentUser');
const passkeyController = require('../controllers/auth/passkeyController');

const loginLimiter = require("../middleware/loginLimiter");
const blockDangerousAuthRedirectQuery = require('../middleware/blockDangerousAuthRedirectQuery');
const tokenCheck = require("../middleware/tokenCheck");
const requireAuth = require("../middleware/requireAuth");

// Reject ?redirect=… pointing at /api or API host:port (Burp / open-redirect / SSRF-style probes)
router.use('/login', blockDangerousAuthRedirectQuery);
router.use('/register', blockDangerousAuthRedirectQuery);

// Check username availability route
// Access at: "http://localhost:5000/api/users/checkUsername"
router.post('/checkUsername', checkUsername);

// Check email availability route
// Access at: "http://localhost:5000/api/users/checkEmail"
router.post('/checkEmail', checkEmail);

// register rout
// you can acess this api by going to "http://localhost:5000/api/users/register"
router.post('/register', register);

// login route — rate limit failed attempts per IP (see loginLimiter); account lock per email in controller
// http://localhost:5000/api/users/login
router.post('/login', loginLimiter, login);
// router.post('/login',loginLimiter, tokenCheck, login);
// verify rout
// you can acess this api by going to "http://localhost:5000/api/users/resendOTP"
router.post('/resendOTP', reSendOTP);

// verify route
// you can acess this api by going to "http://localhost:5000/api/users/verifyOTP"
// No tokenCheck: axios may still hold a valid accessToken during login/OTP testing;
// verifyOTP validates email + OTP in DB — Bearer would incorrectly return "already logged in".
router.post('/verifyOTP', verifyOTP);

// forgotPassword route
// you can acess this api by going to "http://localhost:5000/api/users/forgotPassword"
router.post('/forgotPassword',tokenCheck, forgotPassword);

// verify OTP for forgot password flow
// you can acess this api by going to "http://localhost:5000/api/users/verifyForgotPasswordOTP"
router.post('/verifyForgotPasswordOTP', verifyForgotPasswordOTP);

// verify rout
// you can acess this api by going to "http://localhost:5000/api/users/resetPassword"
router.post('/resetPassword',tokenCheck, resetPassword);

// check if new password was previously used (e.g. before reset / change password)
router.post('/checkPasswordHistory', checkPasswordHistory);

// refresh token route
// you can access this api by going to "http://localhost:5000/api/users/refreshToken"
router.post('/refreshToken', refreshToken);

// get current user route (requires valid JWT; user resolved from req.user set by requireAuth)
router.get('/getCurrentUser', requireAuth, getCurrentUser);

// WebAuthn / passkeys (profile step-up + registration)
router.post('/passkey/register-options', requireAuth, passkeyController.registerOptions);
router.post('/passkey/register-verify', requireAuth, passkeyController.registerVerify);
router.post('/passkey/authentication-options', requireAuth, passkeyController.authenticationOptions);
router.patch('/profile', requireAuth, passkeyController.updateProfile);

module.exports = router;
