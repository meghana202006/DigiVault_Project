const { redis } = require('./redisCache');
const File = require('../models/file');
const { getStorageStatsFromMongo } = require('./storageCalculator');

const STORAGE_OVERVIEW_PREFIX = 'storage_overview:';
const STORAGE_GLOBAL_PREFIX = 'storage_global:';
const STORAGE_OVERVIEW_TTL = 60 * 60; // 1 hour
const STORAGE_STATS_PREFIX = 'storage:stats:';
const STORAGE_STATS_TTL = 900; // 15 minutes

const FILE_TYPE_TO_SECTION = {
    document: 'Documents',
    image: 'Images',
    audio: 'Audio',
    video: 'Videos',
    private: 'Private'
};

const redisService = {
    /**
     * Adds a file to the user's recent list in Redis.
     */
    addFileToRecent: async (userId, fileData, sectionType) => {
        const globalKey = `recent:user:${userId}:all`;
        const sectionKey = `recent:user:${userId}:${sectionType}`;
        const timestamp = Date.now();
        
        const member = typeof fileData === 'object' ? JSON.stringify(fileData) : fileData;

        const pipeline = redis.pipeline();
        pipeline.zadd(globalKey, timestamp, member);
        pipeline.zadd(sectionKey, timestamp, member);
        pipeline.zremrangebyrank(globalKey, 0, -11);
        pipeline.zremrangebyrank(sectionKey, 0, -11);
        await pipeline.exec();
    },

    /**
     * Fetches recent files from Redis (Newest first).
     */
    getRecentFiles: async ({ userId, sectionId, limit }) => {
        const key = sectionId && sectionId !== 'all' 
            ? `recent:user:${userId}:${sectionId}` 
            : `recent:user:${userId}:all`;

        const rawData = await redis.zrevrange(key, 0, limit - 1);

        return rawData.map(item => {
            try {
                return JSON.parse(item);
            } catch (e) {
                return item;
            }
        });
    },

    /**
     * Migration: Pull latest files from DB if Redis is empty.
     */
    sendRecentFilesFromDB: async (userId) => {
        const globalKey = `recent:user:${userId}:all`;
        const count = await redis.zcard(globalKey);
        
        if (count > 0) return;

        const recentFiles = await File.find({ user: userId })
            .sort({ createdAt: -1 })
            .limit(10)
            .lean();

        if (recentFiles.length === 0) return;

        const pipeline = redis.pipeline();
        recentFiles.forEach(file => {
            const score = new Date(file.createdAt).getTime();
            const { url, security, ...safeFile } = file; 
            pipeline.zadd(globalKey, score, JSON.stringify(safeFile));
        });

        await pipeline.exec();
    },

    /**
     * Removes a file from the recent sets (both global :all and section-specific).
     * Members are stored as JSON.stringify(fileObject), so we find by fileId then zrem the exact member.
     */
    removeFileFromRecent: async (userId, fileIdOrData, sectionType) => {
        const globalKey = `recent:user:${userId}:all`;
        const sectionKey = sectionType ? `recent:user:${userId}:${sectionType}` : null;
        const fileIdStr = typeof fileIdOrData === 'string' ? fileIdOrData : (fileIdOrData?._id != null ? String(fileIdOrData._id) : null);
        if (!fileIdStr) return;

        const findMember = (list) => list.find((m) => {
            try {
                const parsed = JSON.parse(m);
                return parsed && String(parsed._id) === fileIdStr;
            } catch (_) {
                return false;
            }
        });

        let memberToRemove = findMember(await redis.zrange(globalKey, 0, -1));
        if (!memberToRemove && sectionKey) {
            memberToRemove = findMember(await redis.zrange(sectionKey, 0, -1));
        }
        if (!memberToRemove) return;

        const pipeline = redis.pipeline();
        pipeline.zrem(globalKey, memberToRemove);
        if (sectionKey) pipeline.zrem(sectionKey, memberToRemove);
        await pipeline.exec();
    },

    /**
     * Compute storage overview from DB (bytes per section, lastUpdated) and return same shape as frontend.
     */
    getStorageOverviewFromDb: async (userId) => {
        const sections = {
            Documents: { storage: 0, lastUpdated: null },
            Images: { storage: 0, lastUpdated: null },
            Audio: { storage: 0, lastUpdated: null },
            Videos: { storage: 0, lastUpdated: null },
            Private: { storage: 0, lastUpdated: null },
            Trash: { storage: 0, lastUpdated: null }
        };

        const files = await File.find({ user: userId }).select('fileType size createdAt').lean();
        const gb = 1024 * 1024 * 1024;

        for (const file of files) {
            const section = FILE_TYPE_TO_SECTION[file.fileType] || 'Private';
            if (sections[section] !== undefined) {
                sections[section].storage += (file.size || 0) / gb;
                if (file.createdAt) {
                    const fileDate = new Date(file.createdAt);
                    if (!sections[section].lastUpdated || fileDate > new Date(sections[section].lastUpdated)) {
                        sections[section].lastUpdated = file.createdAt;
                    }
                }
            }
        }

        Object.keys(sections).forEach(section => {
            sections[section].storage = Math.round(sections[section].storage * 100) / 100;
        });

        return sections;
    },

    /**
     * Store storage overview in Redis and update global storage key (totalUsedGB for main card/circle).
     * Call this on every upload and delete so the main Storage Overview card stays in sync.
     */
    setStorageOverviewInRedis: async (userId, storageData) => {
        const key = STORAGE_OVERVIEW_PREFIX + userId;
        await redis.set(key, JSON.stringify(storageData), 'EX', STORAGE_OVERVIEW_TTL);

        const totalUsedGB = Object.keys(storageData || {}).reduce(
            (sum, section) => sum + (Number(storageData[section]?.storage) || 0),
            0
        );
        const globalKey = STORAGE_GLOBAL_PREFIX + userId;
        const globalPayload = JSON.stringify({
            totalUsedGB: Math.round(totalUsedGB * 100) / 100,
            updatedAt: new Date().toISOString()
        });
        await redis.set(globalKey, globalPayload, 'EX', STORAGE_OVERVIEW_TTL);

        // Invalidate storage stats cache so next GET /storage-stats recalculates from Mongo
        await redis.del(STORAGE_STATS_PREFIX + userId).catch(() => {});

        return storageData;
    },

    /**
     * Get global storage (total used GB) from Redis for the main Storage Overview card/circle.
     */
    getGlobalStorageFromRedis: async (userId) => {
        const key = STORAGE_GLOBAL_PREFIX + userId;
        const raw = await redis.get(key);
        if (!raw) return null;
        try {
            return JSON.parse(raw);
        } catch (_) {
            return null;
        }
    },

    /**
     * Get storage overview from Redis (or null if missing).
     */
    getStorageOverviewFromRedis: async (userId) => {
        const key = STORAGE_OVERVIEW_PREFIX + userId;
        const raw = await redis.get(key);
        if (!raw) return null;
        try {
            return JSON.parse(raw);
        } catch (_) {
            return null;
        }
    },

    /**
     * Get storage stats (total + section-wise) from Redis or MongoDB. Caches in Redis for 5 minutes.
     * Uses storageCalculator for MongoDB aggregation; invalidated on upload/delete via setStorageOverviewInRedis.
     */
    getStorageStats: async (userId) => {
        const key = STORAGE_STATS_PREFIX + userId;
        const cached = await redis.get(key);
        if (cached) {
            try {
                return JSON.parse(cached);
            } catch (_) {
                // fall through to recalc
            }
        }
        const stats = await getStorageStatsFromMongo(userId);
        await redis.set(key, JSON.stringify(stats), 'EX', STORAGE_STATS_TTL);
        return stats;
    },

    /**
     * Invalidate storage stats cache for a user (e.g. after upload/delete). Optional; setStorageOverviewInRedis already does this.
     */
    invalidateStorageStats: async (userId) => {
        await redis.del(STORAGE_STATS_PREFIX + userId).catch(() => {});
    }
};

module.exports = redisService;