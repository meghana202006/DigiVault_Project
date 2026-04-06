const dotenv = require('dotenv');
const path = require('path');

// Load .env first so RCLONE_PATH etc. are set before any module reads them.
// override:true ensures stale shell/system vars (e.g. old RCLONE_MEGA_REMOTE) don't override project .env.
dotenv.config({ path: path.join(__dirname, '.env'), override: true });

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const easyWaf = require('easy-waf').default;
console.log("EasyWAF Import Type:", typeof easyWaf);

const connectDB = require('./src/config/db');
const userRoutes = require('./src/routes/userRoutes');
const fileRoutes = require('./src/routes/fileRoutes');
const scanRoutes = require('./src/routes/scanRoutes');
const vaultRoutes = require('./src/routes/vaultRoutes');
const {connectToMega} = require('./src/config/mega');
const { redis } = require('./src/utils/redisCache'); // Import Redis connection from cacheMethods
const http = require('http');
const { startRcloneDaemon } = require('./src/config/launcher');
const { checkMegaConnection } = require('./src/config/megaConnectCheck');


connectDB();

// Hostnames allowed to appear after "//" in the raw request URL (query/path). Any other
// http(s)://-style target (e.g. ?redirect=http://evil.com) is blocked by easy-waf openRedirect.
// Include :port forms — easy-waf matches the full host segment (e.g. localhost:5173).
// Do NOT whitelist the API port (5000): ?redirect=http://127.0.0.1:5000/api/... would pass openRedirect.
// Frontend / safe redirect targets only (Vite and bare loopback names without API port).
const WAF_QUERY_URL_WHITELIST = [
  'localhost',
  '127.0.0.1',
  'localhost:5173',
  '127.0.0.1:5173',
  ...(process.env.WAF_QUERY_URL_WHITELIST || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
];

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app)

app.use(express.json());
app.use(cookieParser()); // Parse cookies from request
app.use(cors({
    origin: function (origin, callback) {
        if (!origin) return callback(null, true);
        try {
            const url = new URL(origin);
            if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
                return callback(null, true);
            }
            callback(new Error('Not allowed by CORS'));
        } catch {
            callback(new Error('Not allowed by CORS'));
        }
    },
    credentials: true
}));

// Per-route limiters: login only — see src/config/rateLimiters.js; vault unlock backoff — src/utils/vaultUnlockBackoff.js

// WAF should run globally before route handlers so attacks are inspected early.
app.use(easyWaf({
    // Start in dry mode: log suspicious requests, do not block.
    dryMode: false,
    // Open redirect / phishing URL in query (e.g. /api/users/login?redirect=http://malicious-site.com).
    // easy-waf matches "//domain" in the URL; only whitelisted hostnames are allowed.
    queryUrlWhitelist: [...new Set(WAF_QUERY_URL_WHITELIST)],
    // DIGIVAULT_WAF_RESPONSE: frontend uses this sentinel so only real WAF blocks show the security banner.
    // {moduleName} is replaced by easy-waf (e.g. noSqlInjection) for user-facing category text.
    customBlockedPage: `
        <!--DIGIVAULT_WAF_RESPONSE-->
        <div style="text-align:center; margin-top:50px; font-family:sans-serif;">
            <span data-digivault-waf="1" data-waf-module="{moduleName}" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)" aria-hidden="true"></span>
            <h1 style="color:red;">🛡️ DigiVault Security Shield</h1>
            <p>Your request was flagged as a potential security threat.</p>
            <hr style="width:50%;">
            <p><strong>Reason:</strong> Malicious payload detected (WAF Block)</p>
            <p><strong>Category:</strong> {moduleName}</p>
            <p><em>This incident has been logged for the administrator.</em></p>
        </div>
    `,
    // Restrict allowed methods for this API surface.
    allowedHTTPMethods: ['GET', 'POST', 'PUT', 'DELETE','PATCH'],
    modules: {
        directoryTraversal: { enabled: true },
        xss: { enabled: true },
        badBots: { enabled: true },
        noSqlInjection: { enabled: true },
        openRedirect: { enabled: true },
    }
}));


app.use(express.json());

// Redis connection event handlers (using imported redis from cacheMethods)
redis.on('connect', () => {
    console.log('[Redis] Connecting to Redis...');
});

redis.on('ready', () => {
    console.log('[Redis] Redis client ready');
});

redis.on('error', (err) => {
    console.error('[Redis] Redis connection error:', err);
});

redis.on('close', () => {
    console.log('[Redis] Redis connection closed');
});

redis.on('reconnecting', () => {
    console.log('[Redis] Reconnecting to Redis...');
});
// users
app.use('/api/users', userRoutes);

// files
app.use('/api/files', fileRoutes);

// scan-before-cipher (raw file → ClamAV + YARA → short-lived upload token)
app.use('/api/scan', scanRoutes);

// private vault (status / setup / verify / lock)
app.use('/api/vault', vaultRoutes);

const PORT = process.env.PORT || 5000

// Disable request timeout for large uploads (e.g. 500MB+); keep-alive 6 minutes for long uploads
server.timeout = 0;
server.keepAliveTimeout = 360000; // 6 minutes

const start = async () => {
    try {
        // 1. Kick off the background process
        startRcloneDaemon();

        // 2. Wait for the connection to be verified (polling)
        await checkMegaConnection(); 

        // 3. Only then start the HTTP server
        server.listen(PORT, () => {
            console.log(`✅ Server is running on ${PORT}`);
        });
    } catch (error) {
        console.error(`❌ Critical Error: ${error.message}`);
        process.exit(1);
    }
};

start();
