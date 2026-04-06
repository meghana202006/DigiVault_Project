const express = require('express');
const router = express.Router();
const requireAuth = require('../middleware/requireAuth');
const { vaultUnlockBackoffGuard } = require('../utils/vaultUnlockBackoff');
const { vaultStatus } = require('../controllers/vault/vaultStatusController');
const { vaultSetup } = require('../controllers/vault/vaultSetupController');
const { vaultVerify } = require('../controllers/vault/vaultVerifyController');
const { vaultLock } = require('../controllers/vault/vaultLockController');

router.get('/status', requireAuth, vaultStatus);
router.post('/setup', requireAuth, vaultSetup);
router.post('/verify', requireAuth, (req, res, next) => {
  vaultUnlockBackoffGuard(req, res, next).catch(next);
}, vaultVerify);
router.post('/lock', requireAuth, vaultLock);

module.exports = router;
