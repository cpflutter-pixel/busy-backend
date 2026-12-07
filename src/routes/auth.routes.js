const express = require('express');
const jwt = require('jsonwebtoken');

const User = require('../models/User');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');

const router = express.Router();

// POST /api/v1/auth/request-otp
router.post('/request-otp', async (req, res, next) => {
  try {
    const identifier = String(req.body.identifier || '').trim();
    if (identifier.length < 10) {
      throw new ApiError(400, 'Enter a valid 10-digit mobile number or email.', 'VALIDATION_ERROR');
    }

    // For free-tier dev/demo without paid SMS gateway, OTP defaults to 1234.
    const otpCode = process.env.FIXED_DEV_OTP || '1234';
    const otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000);

    await User.findOneAndUpdate(
      { identifier },
      { identifier, otpCode, otpExpiresAt },
      { upsert: true, new: true }
    );

    res.json({
      success: true,
      message: 'OTP sent successfully',
      expiresInSeconds: 300,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/auth/verify-otp
router.post('/verify-otp', async (req, res, next) => {
  try {
    const identifier = String(req.body.identifier || '').trim();
    const otp = String(req.body.otp || '').trim();

    const user = await User.findOne({ identifier });
    if (!user || !user.otpCode || user.otpCode !== otp) {
      throw new ApiError(401, 'Invalid OTP.', 'AUTH_ERROR');
    }
    if (user.otpExpiresAt && user.otpExpiresAt < new Date()) {
      throw new ApiError(401, 'OTP expired. Request a new one.', 'AUTH_ERROR');
    }

    user.otpCode = undefined;
    user.otpExpiresAt = undefined;
    await user.save();

    const secret = process.env.JWT_SECRET || 'dev_secret_change_me';
    const accessToken = jwt.sign(
      { userId: user._id.toString(), identifier: user.identifier },
      secret,
      { expiresIn: '30d' }
    );

    res.json({
      success: true,
      accessToken,
      user: {
        id: user._id,
        identifier: user.identifier,
        name: user.name,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/auth/logout
router.post('/logout', requireAuth, (_req, res) => {
  res.status(204).send();
});

module.exports = router;
