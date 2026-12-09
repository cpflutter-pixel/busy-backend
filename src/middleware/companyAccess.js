const mongoose = require('mongoose');

const Company = require('../models/Company');
const { ApiError } = require('./errorHandler');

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
      .select('_id')
      .lean();
    if (!company) {
      throw new ApiError(403, 'You do not have access to this company.', 'FORBIDDEN');
    }

    req.companyId = company._id;
    return next();
  } catch (err) {
    return next(err);
  }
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

module.exports = { requireCompanyAccess, requireValidIdParam, pick };
