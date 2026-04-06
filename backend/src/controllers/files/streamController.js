const File = require('../../models/file');
const User = require('../../models/userModel');
const { getStorage } = require('../../config/mega'); // We need this to verify connection
const { decryptPasskey, decryptFileLink } = require('../../utils/crypto'); // We need to make this function!
const { File: MegaFile } = require('megajs'); // Import MegaJS File class

const streamFile = async (req, res) => {
    try {
        const fileId = req.params.id;
        const userId = req.user.id;

        // Find the file and ensure it belongs to the user
        const fileDoc = await File.findOne({ _id: fileId, user: userId });
        // file check
        if (!fileDoc) {
            return res.status(404).json({ message: "File not found" });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(401).json({ message: "User not found." });
        }

        // Use passkey to decrypt URL if stored encrypted; otherwise use URL as-is (plain MEGA link).
        let megaLink;
        if (user.passkey) {
            const rawUserPasskey = decryptPasskey(user.passkey);
            megaLink = decryptFileLink(fileDoc.url, rawUserPasskey);
        } else {
            megaLink = fileDoc.url;
        }
        if (!megaLink || typeof megaLink !== 'string') {
            return res.status(500).json({ message: "File link unavailable." });
        }

        // Connect to MEGA and Stream
        const file = MegaFile.fromURL(megaLink);

        // Load attributes (name, size) from MEGA to ensure link is valid
        await file.loadAttributes();

        // Set Headers so the browser knows it's a video/image
        res.setHeader('Content-Type', fileDoc.mimeType);
        res.setHeader('Content-Length', fileDoc.size);
        
        // Pipe the stream (download from MEGA -> send to User)
        file.download().pipe(res);

    } catch (error) {
        console.error("Stream Error:", error);
        res.status(500).json({ message: "Failed to stream file", error: error.message });
    }
};

module.exports = { streamFile };