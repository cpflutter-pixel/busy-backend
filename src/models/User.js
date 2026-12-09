const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    identifier: { type: String, required: true, unique: true, trim: true, lowercase: true },
    name: { type: String, default: '', trim: true },
    email: { type: String, trim: true, lowercase: true },
    otpHash: { type: String },
    otpExpiresAt: { type: Date },
    otpAttempts: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);
