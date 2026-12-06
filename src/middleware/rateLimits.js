import rateLimit from 'express-rate-limit';

const limiter = (windowMinutes, limit, message, extra = {}) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { success: false, message, errors: [] },
    ...extra
  });

/** Every API request: generous ceiling against scripted abuse. */
export const apiLimiter = limiter(15, 1000, 'Too many requests. Please slow down and try again shortly.');

/** Login / register / refresh, per IP. */
export const authLimiter = limiter(15, 30, 'Too many sign-in attempts. Please wait 15 minutes and try again.');

/** Sending or checking emailed codes, per IP. */
export const codeLimiter = limiter(15, 20, 'Too many code requests. Please wait 15 minutes and try again.');

/** AI assistant, per user (falls back to IP). */
export const aiLimiter = limiter(60, 60, 'You have reached the AI assistant limit for this hour. Please try again later.', {
  keyGenerator: (req) => req.user?.id || req.ip
});
