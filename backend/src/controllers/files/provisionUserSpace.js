// const { v4 : uuidv4 } = require('uuid');
// const { Storage } = require('megajs')

// async function provisionUserSpace(){
//     try {
//         console.log("Starting MEGA space provisioning...");
        
//         // Generate a unique id for each user
//         const userInternalId = uuidv4();
//         console.log("Generated UUID:", userInternalId);

//         console.log("Connecting to MEGA storage...");
//         const storage = await new Storage({
//             email :process.env.MEGA_EMAIL,
//             password :process.env.MEGA_PASSWORD,
//         }).ready;
//         console.log("MEGA storage connected successfully");

//         const rootFolder = `u_${userInternalId}`;
//         console.log("Creating root folder:", rootFolder);
//         const userRoot = await storage.mkdir(rootFolder);
//         console.log("Root folder created with nodeId:", userRoot.nodeId);

//         //3. Create default sections in the root folder 
//         const sections = ['Documents', 'Images', 'Audio', 'Videos', 'Private'];
//         const folderMappings = {};

//         console.log("Creating default sections...");
//         for(const section of sections){
//             const folder = await storage.mkdir({
//                 name:section,
//                 target:userRoot
//             })
//             folderMappings[section] = folder.nodeId;
//             console.log(`Created section '${section}' with nodeId:`, folder.nodeId);
//         }
        
//         const result = {
//             uuid:userInternalId,
//             rootNodeId:userRoot.nodeId,
//             sectionNodeIds:folderMappings,
//         };
        
//         console.log("MEGA space provisioning completed successfully");
//         return result;
//     } catch (error) {
//         console.error("Error in provisionUserSpace:", error);
//         throw error;
//     }
// }

// module.exports = {provisionUserSpace};

const { v4: uuidv4 } = require('uuid');
const { rclonePost } = require('../../utils/rcloneClient');
const { REMOTE_NAME } = require('../../config/rcloneConfig');

async function provisionUserSpace() {
    try {
        console.log("Starting MEGA space provisioning via rclone rcd...");
        console.log("Using rclone remote:", REMOTE_NAME, "(set RCLONE_MEGA_REMOTE in .env if this should be different)");
        
        const userInternalId = uuidv4();
        const rootFolderName = `u_${userInternalId}`;
        const sections = ['Documents', 'Images', 'Audio', 'Videos', 'Private'];
        const folderMappings = {};

        // 1. Create the root folder
        // 'fs' is the remote name, 'remote' is the path
        await rclonePost('operations/mkdir', {
            fs: `${REMOTE_NAME}:`,
            remote: rootFolderName
        });
        console.log(`Root folder '${rootFolderName}' created on Mega.`);

        // 2. Create sub-sections
        // We do this sequentially to ensure stability
        for (const section of sections) {
            const sectionPath = `${rootFolderName}/${section}`;
            
            await rclonePost('operations/mkdir', {
                fs: `${REMOTE_NAME}:`,
                remote: sectionPath
            });

            // With rclone, the "ID" is the path
            folderMappings[section] = sectionPath;
            console.log(`Section '${section}' created at: ${sectionPath}`);
        }

        console.log("MEGA space provisioning completed successfully.");
        
        return {
            uuid: userInternalId,
            rootNodeId: rootFolderName, // Reference for later rclone calls
            sectionNodeIds: folderMappings,
        };
    } catch (error) {
        console.error("Error in provisionUserSpace (rclone):", error);
        throw error;
    }
}

module.exports = { provisionUserSpace };