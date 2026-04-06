const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = mongoose.Schema({
    username: {
        type: String,
        required: true
    },
    email: {
        type: String,
        required: true,
        lowercase: true,
        trim: true,
        unique: true
    },
    password: {
        type: String,
        required: true
    },
    passwordHistory: [
        {
          hash: { type: String, required: true },
          changedAt: { type: Date, default: Date.now }
        }
      ],
    security:{
        salt: {
            type: [Number],
            required: true
        },
        recoveryVault: {
            type: [Number],
            required: true
        },
        vaultIv: {
            type: [Number],
            required: true
        }
    },
    megaStorage:{
        uuid:{
            type:String,
            unique:true,
            sparse:true,
            required:false
        },
        rootNodeId:{
            type:String,
            required:false
        },
        sectionNodeIds:{
            type:Map,
            of:String,
            required:false,
        }

    },
    hasPrivateVault: { type: Boolean, default: false },
    privateVaultHash: { type: String, required: false },
    privateVaultHint: { type: String, required: false },

    otp: { type: String },
    otpExpires: { type: Date },

    /** Failed password attempts (reset on successful login). */
    failedLoginAttempts: { type: Number, default: 0 },
    /** When set and in the future, login with correct password is blocked (account lockout). */
    loginLockedUntil: { type: Date, default: null },

    /** WebAuthn passkeys for step-up auth (e.g. profile changes). */
    passkeys: [
      {
        credentialID: { type: Buffer, required: true },
        credentialPublicKey: { type: Buffer, required: true },
        counter: { type: Number, default: 0 },
        transports: [{ type: String }],
      },
    ],

    profilePreferences: {
      emailNotifications: { type: Boolean, default: false },
      autoBackup: { type: Boolean, default: false },
    },
  },

  { timestamps: true }
);

// encrytion password before saving
const MAX_PASSWORD_HISTORY = 5;

userSchema.pre('save', async function(){
   if(!this.isModified('password')){
    return;
   }
   const salt = await bcrypt.genSalt(10);
   this.password = await bcrypt.hash(this.password, salt);

   // On first registration (new user), store initial password hash in history
   if (this.isNew) {
     this.passwordHistory = this.passwordHistory || [];
     this.passwordHistory.push({ hash: this.password, changedAt: new Date() });
     if (this.passwordHistory.length > MAX_PASSWORD_HISTORY) {
       this.passwordHistory = this.passwordHistory.slice(-MAX_PASSWORD_HISTORY);
     }
   }
});
// check the password
userSchema.methods.matchPassword = async function(enterPass) {
    return await bcrypt.compare(enterPass, this.password);
};

const User = mongoose.model('User', userSchema);
module.exports = User;