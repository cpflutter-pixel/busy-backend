const mongoose = require('mongoose');

const Company = require('../models/Company');
const { ApiError } = require('./errorHandler');
const { membershipOf, planOf } = require('../config/access');

/**
 * Resolves the company from query / body / `x-company-id` header and makes
 * sure the signed-in user is its owner or a member. Sets `req.companyId`.
 */
async function requireCompanyAccess(req, _res, next) {
  try {
    const sources = [req.query.companyId, req.body && req.body.companyId, req.headers['x-company-id']]
      .filter((v) => v !== undefined && v !== null && v !== '')
      .map(String);
    if (new Set(sources).size > 1) {
      throw new ApiError(400, 'Conflicting companyId values in request.', 'VALIDATION_ERROR');
    }
    const companyId = sources[0] || '';
    if (!mongoose.isValidObjectId(companyId)) {
      throw new ApiError(400, 'Valid companyId is required.', 'VALIDATION_ERROR');
    }

    const company = await Company.findOne({
      _id: companyId,
      ...Company.accessFilter(req.user.userId),
    })
      .select('_id ownerId members plan')
      .lean();
    if (!company) {
      throw new ApiError(403, 'You do not have access to this company.', 'FORBIDDEN');
    }

    req.companyId = company._id;
    req.membership = membershipOf(company, req.user.userId);
    req.plan = planOf(company);
    // Expired paid plan → the company is read-only until it is renewed.
    const allowedWhenExpired = /\/settings\/(upgrade-request|notifications\/read)$/.test(
      (req.originalUrl || '').split('?')[0]
    );
    if (req.plan.expired && !allowedWhenExpired && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      throw new ApiError(
        402,
        `The ${req.plan.label} plan expired. Ask the admin to renew it; until then the company is read-only.`,
        'PLAN_EXPIRED'
      );
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Requires a right (key, or function of req returning a key) after
 * requireCompanyAccess. Owner / admin always pass.
 */
function requireRight(right) {
  return (req, _res, next) => {
    const key = typeof right === 'function' ? right(req) : right;
    if (!key || req.membership?.rights?.[key]) return next();
    return next(new ApiError(403, 'You do not have permission for this action.', 'NO_RIGHT'));
  };
}

/** Rejects requests whose `:id` route param is not a valid ObjectId. */
function requireValidIdParam(req, _res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return next(new ApiError(400, 'Invalid id.', 'VALIDATION_ERROR'));
  }
  return next();
}

/** Copies only the allowed keys from `source`. */
function pick(source, keys) {
  const out = {};
  for (const key of keys) {
    if (source && source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

module.exports = {
  requireRight, requireCompanyAccess, requireValidIdParam, pick };
