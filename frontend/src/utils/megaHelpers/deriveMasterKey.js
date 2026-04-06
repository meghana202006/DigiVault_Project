// import { openDB } from 'idb';
// import { deriveMasterKey } from './genMasterKey';

// const DB_NAME = 'DigiVault_Security';
// const STORE_NAME = 'keys';
// const dbPromise = openDB(DB_NAME, 2 , {
//     upgrade(db){
//         if(!db.objectStoreNames.contains(STORE_NAME)){
//             db.createObjectStore(STORE_NAME);
//         }
//     }
// })

// const deriveAndStoreMasterKey = async(userPassword , salt) =>{
//    try{
//     if(!userPassword || !salt){
//         throw new Error('User password and salt are required');
//     }
   
//     let masterKey;

//     try{
//         masterKey = await deriveMasterKey(userPassword, salt);
//     }catch(error){
//         console.error('Error deriving master key:', error);
//         throw new Error('Failed to derive master key');
//     }
//     let db;
//     try{
//         db = await dbPromise;
//     }catch(error){
//         console.error('Error opening database:', error);
//         throw new Error('Failed to open database');
//     }
//     try{
//         await db.put(STORE_NAME, masterKey, 'master_key');
//          console.log('Master key stored successfully');
//     }catch(error){
//         console.error('Error storing master key:', error);
//         throw new Error('Failed to store master key');
//     }
//     return masterKey;
// }catch(error){
//     console.error('Error deriving and storing master key:', error);
//     throw new Error('Failed to derive and store master key');
// }
// }

// const getMasterKey = async() =>{
//     const db = await openDB(DB_NAME, 2);
//     const masterKey = await db.get(STORE_NAME, 'master_key');
//     if(!masterKey){
//         throw new Error('Master key not found');
//     }
//     return masterKey;
// }

import { deriveMasterKey as deriveMasterKeyImpl } from './genMasterKey';
import { getRecoveryKey } from './dbStorage';

/**
 * Derives the Master Key from the user's password and salt.
 * No longer stores the key in IndexedDB; returns it for immediate use.
 */
const deriveMasterKey = async (userPassword, salt) => {
    try {
        if (!userPassword || !salt) {
            throw new Error('User password and salt are required');
        }

        // 1. Ensure salt is a Uint8Array if it's coming raw from the server
        const saltBuffer = salt instanceof Uint8Array ? salt : new Uint8Array(salt);

        // 2. Perform the derivation
        const masterKey = await deriveMasterKeyImpl(userPassword, saltBuffer);

        console.log('Master key derived successfully');
        return masterKey;

    } catch (error) {
        console.error('Error in Master Key derivation process:', error);
        throw new Error('Failed to derive master key: ' + error.message);
    }
};

/**
 * Returns the key used to wrap/unwrap file keys (stored in IndexedDB after login).
 * This is the recovery key; file keys are wrapped with it for upload and unwrapped for decrypt.
 */
const getMasterKey = async () => {
    return getRecoveryKey();
};

export { deriveMasterKey, getMasterKey };


