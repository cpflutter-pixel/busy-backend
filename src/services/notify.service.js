const Notification = require('../models/Notification');

/**
 * Saves an in-app notification. Never throws: a failed notification must not
 * fail the action that caused it. (Push via FCM can be added here later.)
 */
async function notify(companyId, { userId = null, title, body, route, refId }) {
  try {
    await Notification.create({
      companyId,
      userId,
      title: String(title).slice(0, 120),
      body: String(body).slice(0, 500),
      route,
      refId,
    });
  } catch (err) {
    console.error('notify failed', err.message);
  }
}

module.exports = { notify };
