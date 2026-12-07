const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    identifier: { type: String, required: true, unique: true, trim: true },
    name: { type: String, default: 'BUSY User' },
    otpCode: { type: String },
    otpExpiresAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);
