const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');

const User = require('../models/User');
const { requireAuth } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');
const otp = require('../services/otp.service');

const router = express.Router();

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.OTP_RATE_LIMIT) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'RATE_LIMITED',
    message: 'Too many attempts. Please try again after 15 minutes.',
  },
});

function normalizeIdentifier(raw) {
  return String(raw || '').trim().toLowerCase();
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

// POST /api/v1/auth/request-otp
router.post('/request-otp', otpLimiter, async (req, res, next) => {
  try {
    const identifier = normalizeIdentifier(req.body.identifier);
    const email = otp.isEmail(identifier);
    if (!email && !otp.isPhone(identifier)) {
      throw new ApiError(400, 'Enter a valid email address or 10-digit mobile number.', 'VALIDATION_ERROR');
    }

    const devOtp = otp.fixedDevOtp();
    let code;
    if (devOtp) {
      code = devOtp;
    } else if (email && otp.smtpConfigured()) {
      code = otp.generateOtp();
    } else if (email) {
      throw new ApiError(503, 'Email login is not configured on the server yet.', 'OTP_UNAVAILABLE');
    } else {
      throw new ApiError(400, 'SMS login is not available. Please sign in with your email address.', 'OTP_UNAVAILABLE');
    }

    await User.findOneAndUpdate(
      { identifier },
      {
        $set: {
          otpHash: otp.hashOtp(identifier, code),
          otpExpiresAt: new Date(Date.now() + otp.OTP_TTL_MS),
          otpAttempts: 0,
        },
        $setOnInsert: { identifier },
      },
      { upsert: true, new: true }
    );

    if (!devOtp) {
      try {
        await otp.sendOtpEmail(identifier, code);
      } catch (mailErr) {
        console.error('OTP email failed:', mailErr.message);
        throw new ApiError(502, 'Could not send the OTP email. Please try again.', 'OTP_SEND_FAILED');
      }
    }

    res.json({
      success: true,
      message: email ? 'OTP sent to your email.' : 'OTP generated.',
      channel: email ? 'email' : 'dev',
      expiresInSeconds: otp.OTP_TTL_MS / 1000,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/auth/verify-otp
router.post('/verify-otp', otpLimiter, async (req, res, next) => {
  try {
    const identifier = normalizeIdentifier(req.body.identifier);
    const code = String(req.body.otp || '').trim();

    const user = await User.findOne({ identifier });
    if (!user || !user.otpHash || !user.otpExpiresAt) {
      throw new ApiError(401, 'Invalid OTP. Please request a new one.', 'AUTH_ERROR');
    }
    if (user.otpExpiresAt < new Date()) {
      throw new ApiError(401, 'OTP expired. Request a new one.', 'AUTH_ERROR');
    }
    if (user.otpAttempts >= otp.MAX_ATTEMPTS) {
      user.otpHash = undefined;
      user.otpExpiresAt = undefined;
      await user.save();
      throw new ApiError(401, 'Too many wrong attempts. Request a new OTP.', 'AUTH_ERROR');
    }
    if (!safeEqual(user.otpHash, otp.hashOtp(identifier, code))) {
      user.otpAttempts += 1;
      await user.save();
      throw new ApiError(401, 'Invalid OTP.', 'AUTH_ERROR');
    }

    user.otpHash = undefined;
    user.otpExpiresAt = undefined;
    user.otpAttempts = 0;
    await user.save();

    const accessToken = jwt.sign(
      { userId: user._id.toString(), identifier: user.identifier },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({
      success: true,
      accessToken,
      user: { id: user._id, identifier: user.identifier, name: user.name },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/auth/logout
router.post('/logout', requireAuth, (_req, res) => {
  res.status(204).send();
});

// GET /api/v1/auth/me
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.user.userId).select('identifier name email').lean();
    if (!user) throw new ApiError(404, 'User not found', 'NOT_FOUND');
    res.json({ data: user });
  } catch (err) {
    next(err);
  }
});

// PUT /api/v1/auth/me { name, email? } — the sign-in identifier cannot change here.
router.put('/me', requireAuth, async (req, res, next) => {
  try {
    const update = {};
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (name.length > 80) throw new ApiError(400, 'Name is too long.', 'VALIDATION_ERROR');
      update.name = name;
    }
    if (req.body.email !== undefined) {
      const email = String(req.body.email).trim().toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new ApiError(400, 'Email is not valid.', 'VALIDATION_ERROR');
      }
      update.email = email || undefined;
    }
    const user = await User.findByIdAndUpdate(req.user.userId, { $set: update }, { new: true, runValidators: true })
      .select('identifier name email')
      .lean();
    res.json({ data: user });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
