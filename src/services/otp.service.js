const crypto = require('crypto');
const nodemailer = require('nodemailer');

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[6-9]\d{9}$/;

function isEmail(identifier) {
  return EMAIL_RE.test(identifier);
}

function isPhone(identifier) {
  return PHONE_RE.test(identifier);
}

function hashOtp(identifier, otp) {
  const secret = process.env.JWT_SECRET || '';
  return crypto.createHmac('sha256', secret).update(`${identifier}:${otp}`).digest('hex');
}

/**
 * Fixed OTP for local development / demo accounts only. Set FIXED_DEV_OTP
 * in the environment to enable it; leave it unset in a real deployment.
 */
function fixedDevOtp() {
  const v = (process.env.FIXED_DEV_OTP || '').trim();
  return v.length >= 4 ? v : null;
}

function generateOtp() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function smtpConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}

let transporter;
function getTransporter() {
  if (!transporter) {
    // Free option: Gmail with an App Password (≈500 mails/day).
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT) || 465,
      secure: (Number(process.env.SMTP_PORT) || 465) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transporter;
}

async function sendOtpEmail(to, otp) {
  const appName = process.env.APP_NAME || 'FinBook';
  await getTransporter().sendMail({
    from: process.env.SMTP_FROM || `${appName} <${process.env.SMTP_USER}>`,
    to,
    subject: `${appName} login code: ${otp}`,
    text: `Your ${appName} verification code is ${otp}. It expires in 5 minutes. Do not share it with anyone.`,
  });
}

module.exports = {
  OTP_TTL_MS,
  MAX_ATTEMPTS,
  isEmail,
  isPhone,
  hashOtp,
  fixedDevOtp,
  generateOtp,
  smtpConfigured,
  sendOtpEmail,
};
