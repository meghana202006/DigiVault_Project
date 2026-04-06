const express = require('express');
const multer = require('multer');
const requireAuth = require('../middleware/requireAuth');
const { scanUpload } = require('../controllers/files/scanUploadController');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1024 * 1024 * 1024 }
});

router.post('/', requireAuth, upload.single('file'), scanUpload);

module.exports = router;
