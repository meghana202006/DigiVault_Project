const User = require('../../models/userModel');
const {provisionUserSpace} = require('../files/provisionUserSpace');

// Check username availability controller
const checkUsername = async (req, res) => {
    const { username } = req.body;
    
    try {
        // Check if username is provided
        if (!username || username.trim() === '') {
            return res.status(400).json({ 
                available: false, 
                message: 'Username is required' 
            });
        }

        // Normalize username (trim and lowercase for consistency)
        const normalizedUsername = username.trim().toLowerCase();
        
        // Check if username exists (case-insensitive)
        const userExists = await User.findOne({ 
            username: { $regex: new RegExp(`^${normalizedUsername}$`, 'i') } 
        });
        
        if (userExists) {
            return res.status(200).json({ 
                available: false, 
                message: 'Username already taken' 
            });
        }
        
        return res.status(200).json({ 
            available: true, 
            message: 'Username is available' 
        });
    } catch (err) {
        console.log(err);
        return res.status(500).json({ 
            available: false, 
            message: 'Error checking username' 
        });
    }
};

// Check email availability controller
const checkEmail = async (req, res) => {
    const { email } = req.body;
    
    try {
        // Check if email is provided
        if (!email || email.trim() === '') {
            return res.status(400).json({ 
                available: false, 
                message: 'Email is required' 
            });
        }

        // Basic email format validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email.trim())) {
            return res.status(400).json({ 
                available: false, 
                message: 'Invalid email format' 
            });
        }

        // Normalize email (trim and lowercase for consistency)
        const normalizedEmail = email.trim().toLowerCase();
        
        // Check if email exists
        const userExists = await User.findOne({ email: normalizedEmail });
        
        if (userExists) {
            return res.status(200).json({ 
                available: false, 
                message: 'Email already registered' 
            });
        }
        
        return res.status(200).json({ 
            available: true, 
            message: 'Email is available' 
        });
    } catch (err) {
        console.log(err);
        return res.status(500).json({ 
            available: false, 
            message: 'Error checking email' 
        });
    }
};
const {encryptPasskey} = require('../../utils/crypto');
const crypto = require('crypto');

// register controller
const register = async (req,res)=>{
    const {username, email, password, security} = req.body;
    
    try{
        // Safely destructure security object
        const salt = security?.salt;
        const recoveryVault = security?.recoveryVault;
        const vaultIv = security?.vaultIv;
        
        // input type check
        if (
            !username || !email || !password || !salt || !recoveryVault || !vaultIv
        ) {
            return res.status(400).json({
                message: "All fields required",
                missing: {
                    username: !username,
                    email: !email,
                    password: !password,
                    salt: !salt,
                    recoveryVault: !recoveryVault,
                    vaultIv: !vaultIv
                }
            });
        }
        
        // Normalize username
        const normalizedUsername = username.trim().toLowerCase();
        
        // Check if username already exists
        const usernameExists = await User.findOne({ 
            username: { $regex: new RegExp(`^${normalizedUsername}$`, 'i') } 
        });
        if(usernameExists){
            return res.status(400).json({message: 'Username already taken'});
        }
        
        // Check if email already exists
        const lowerEmail = email.toLowerCase().trim();
        const userEx = await User.findOne({email: lowerEmail});
        if(userEx){
            return res.status(400).json({message: 'User already exists'});
        }
        
        // passkey generater
        // const rawPasskey = crypto.randomBytes(16).toString('hex');
        // const protectedPasskey = encryptPasskey(rawPasskey);
        
      

        // 2. PROVISION SPACE FIRST (Await the Rclone RCD process)
        // We do this before creating the user so we have the data ready.
        console.log("Provisioning MEGA space via Rclone RCD...");
        const folderInfo = await provisionUserSpace(); 
        console.log("Folder info received successfully:", folderInfo.uuid);

        // 3. CREATE USER (Including the storage info)
        const user = await User.create({
            username: normalizedUsername,
            email: lowerEmail,
            password,
            security: { salt, recoveryVault, vaultIv },
            megaStorage: {
                uuid: folderInfo.uuid,
                rootNodeId: folderInfo.rootNodeId,
                // Converting object to Map for your schema
                sectionNodeIds: new Map(Object.entries(folderInfo.sectionNodeIds))
            }
        });  
        
        //4. RETURN SUCCESS
        // Now the client receives success only when the folder actually exists.
        console.log("Registration and Provisioning Successful!");
        return res.status(201).json({
            message: "Registration Successful!",
            user: {
                _id: user._id,
                username: user.username,
                email: user.email
            }
        });
    } catch (err) {
        console.log("Register Error:", err);
        const message = err.message || "Registration failed";
        const isRclone = err.isRcloneError === true;
        res.status(500).json({
            message: "Registration failed",
            error: message,
            hint: isRclone
                ? "Check that rclone rcd is running (rclone rcd --rc-no-auth --config \"path/to/rclone.conf\") and that the remote name in .env (RCLONE_MEGA_REMOTE) exists in that config."
                : undefined
        });
    }
};

module.exports = {register, checkUsername, checkEmail};
