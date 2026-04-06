const { spawn, execSync } = require('child_process');
const path = require('path');
const axios = require('axios');
const fs = require('fs');
const { RCLONE_RC_URL, REMOTE_NAME, CONFIGURED_REMOTE_RAW } = require('./rcloneConfig');

const mountFlag = String(process.env.ENABLE_RCLONE_MOUNT || '').trim().toLowerCase();
const ENABLE_RCLONE_MOUNT = mountFlag === 'true' || mountFlag === '1';
const RCLONE_MOUNT_POINT = process.env.RCLONE_MOUNT_POINT || 'C:/Users/Meghana Rodd/rclone_temp_mount';
const RCLONE_MOUNT_DRIVE = String(process.env.RCLONE_MOUNT_DRIVE || 'X:').trim();

async function tryMount(mountPoint) {
  return axios.post(`${RCLONE_RC_URL}/mount/mount`, {
    fs: `${REMOTE_NAME}:`,
    mountPoint,
    vfsOpt: { CacheMode: 3 }
  });
}

function getDriveCandidates() {
  const preferred = /^[a-zA-Z]:$/.test(RCLONE_MOUNT_DRIVE) ? RCLONE_MOUNT_DRIVE.toUpperCase() : 'X:';
  const pool = [preferred, 'Y:', 'Z:', 'W:', 'V:', 'U:'];
  return [...new Set(pool)];
}

function pickFreeDriveLetter() {
  const candidates = getDriveCandidates();
  for (const drive of candidates) {
    if (!fs.existsSync(`${drive}\\`)) return drive;
  }
  return null;
}

function getInitialMountPoint() {
  // On Windows, prefer drive-letter mount directly (more reliable than folder mountpoint).
  if (process.platform === 'win32') {
    return /^[a-zA-Z]:$/.test(RCLONE_MOUNT_DRIVE) ? RCLONE_MOUNT_DRIVE.toUpperCase() : 'X:';
  }
  return RCLONE_MOUNT_POINT;
}

async function startRcloneDaemon() {
  // 1. Kill any existing rclone processes to free the port
  try {
    if (process.platform === 'win32') {
      execSync('taskkill /F /IM rclone.exe /T', { stdio: 'ignore' });
      console.log('🧹 Cleaned up old Rclone processes.');
      // CRITICAL: Give Windows 500ms to actually free up the Port 5572
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  } catch (e) { /* No process found */ }

  // 2. Launch via VBScript
  // This executes the VBScript which then launches rclone in "Mode 0" (Hidden)
  const scriptsDir = path.resolve(__dirname, '..', '..', 'scripts');
  const vbsPath = path.join(scriptsDir, 'launcher.vbs');

  const daemon = spawn('wscript.exe', [vbsPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });

  daemon.unref();

  daemon.on('error', (err) => {
    console.error('❌ Failed to start rclone daemon process:', err.message);
  });

  console.log('🚀 Rclone Daemon spawned. Initializing VFS...');
  console.log(`🧭 Rclone remote resolved in launcher: "${REMOTE_NAME}" (from env: "${CONFIGURED_REMOTE_RAW || 'unset'}")`);
  console.log(`🧩 ENABLE_RCLONE_MOUNT resolved to: ${ENABLE_RCLONE_MOUNT} (raw: "${mountFlag || 'unset'}")`);
  if ((CONFIGURED_REMOTE_RAW || '').toLowerCase() === 'myymega') {
    console.warn('⚠️ Detected typo in RCLONE_MEGA_REMOTE ("myymega"). Auto-correcting to "mymega".');
  }

  // 2. Wait for RCD to be ready, then inject VFS settings
  setTimeout(async () => {
    try {
      await initializeVFS();
    } catch (err) {
      console.error('❌ VFS Auto-Setup failed:', err.message);
    }
  }, 5000); // Give it 5s to wake up
}

async function initializeVFS() {
  console.log('📦 Activating DigiVault VFS Layer...');

  try {
    if (ENABLE_RCLONE_MOUNT) {
      let activeMountPoint = getInitialMountPoint();
      console.log(`📌 Rclone mount is enabled. Attempting mount at: ${activeMountPoint}`);
      // Optional mount path: requires WinFsp/FUSE support.
      try {
        await tryMount(activeMountPoint);
      } catch (mountErr) {
        const errText = mountErr.response?.data?.error || mountErr.message || '';
        console.warn(`⚠️ Mount failed at "${activeMountPoint}": ${errText}`);
        if (!/^[a-zA-Z]:$/.test(activeMountPoint)) {
          const freeDrive = pickFreeDriveLetter();
          if (!freeDrive) {
            throw new Error('No free drive letter found for fallback mount (tried X:/Y:/Z:/W:/V:/U:).');
          }
          activeMountPoint = freeDrive;
          console.log(`🔁 Retrying mount with free drive letter: ${activeMountPoint}`);
          await tryMount(activeMountPoint);
        } else {
          throw mountErr;
        }
      }
      console.log(`✅ Rclone mount initialized at: ${activeMountPoint}`);
      // Best-effort refresh (works only when a VFS mount exists); do not fail startup.
      await axios.post(`${RCLONE_RC_URL}/vfs/refresh`, {
        fs: `${REMOTE_NAME}:`,
        recursive: 'false'
      });
      console.log('✅ DigiVault VFS refresh completed.');
    } else {
      console.log('ℹ️ Skipping mount setup (ENABLE_RCLONE_MOUNT is false).');
      console.log('ℹ️ Skipping VFS refresh because no mount is active.');
    }
  } catch (err) {
    // Non-fatal by design: uploads/streams use rclone RC directly even without mount.
    console.warn('⚠️ VFS mount setup skipped/non-fatal:', err.response?.data?.error || err.message);
  }
}

module.exports = { startRcloneDaemon };
