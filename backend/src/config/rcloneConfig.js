function normalizeRemoteName(rawRemote) {
    const value = String(rawRemote || 'mymega').trim();
    if (!value) return 'mymega';
    if (value.toLowerCase() === 'myymega') return 'mymega';
    return value;
}

const CONFIGURED_REMOTE_RAW = String(process.env.RCLONE_MEGA_REMOTE || 'mymega').trim();
const REMOTE_NAME = normalizeRemoteName(CONFIGURED_REMOTE_RAW);

module.exports = {
    RCLONE_RC_URL: process.env.RCLONE_RC_URL || 'http://localhost:5572',
    REMOTE_NAME,
    CONFIGURED_REMOTE_RAW,
    RC_USER: process.env.RCLONE_RC_USER || '',
    RC_PASS: process.env.RCLONE_RC_PASS || '',
    normalizeRemoteName
};