// src/config/megaConnectCheck.js
const { rclonePost } = require('../utils/rcloneClient');

async function checkMegaConnection(retries = 5, delay = 2000) {
    for (let i = 0; i < retries; i++) {
        try {
            // Attempt a simple no-op call to see if rcd is awake
            await rclonePost('rc/noop', {});
            console.log("✅ Rclone RCD is awake and connected to Mega Pro Elite.");
            return true; 
        } catch (err) {
            console.log(`⏳ Rclone not ready yet, retrying in ${delay/1000}s... (Attempt ${i + 1}/${retries})`);
            await new Promise(res => setTimeout(res, delay));
        }
    }
    throw new Error("❌ Rclone RCD failed to start after multiple attempts.");
}

module.exports = { checkMegaConnection };