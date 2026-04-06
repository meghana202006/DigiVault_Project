const axios = require('axios');
const { RCLONE_RC_URL, RC_USER, RC_PASS } = require('../config/rcloneConfig');

const rcloneClient = axios.create({
    baseURL: RCLONE_RC_URL,
    timeout: 30000,
    headers: {
        'Content-Type': 'application/json',
        ...(RC_USER && RC_PASS && {
            Authorization: 'Basic ' + Buffer.from(`${RC_USER}:${RC_PASS}`).toString('base64')
        })
    }
});

/**
 * Calls rclone rcd endpoints with built-in retry logic
 */
const rclonePost = async (action, params, retries = 2) => {
    try {
        const response = await rcloneClient.post(action, params);
        return response.data;
    } catch (error) {
        // If it's a timeout or a 500 error, and we have retries left...
        if (retries > 0 && (error.code === 'ECONNABORTED' || error.response?.status >= 500)) {
            console.warn(`Retrying ${action}... (${retries} attempts left)`);
            await new Promise(res => setTimeout(res, 1000));
            return rclonePost(action, params, retries - 1);
        }

        const rcloneBody = error.response?.data;
        const rcloneMessage = typeof rcloneBody === 'string'
            ? rcloneBody
            : (rcloneBody?.error || rcloneBody?.message || JSON.stringify(rcloneBody) || error.message);
        console.error(`Rclone RCD Error [${action}]:`, rcloneMessage);

        const err = new Error(rcloneMessage || error.message);
        err.status = error.response?.status;
        err.rcloneResponse = rcloneBody;
        err.isRcloneError = true;
        throw err;
    }
};

module.exports = { rclonePost };