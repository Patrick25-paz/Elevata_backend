import prisma from '../../config/prisma.js';
import { AppError } from '../../utils/errors.js';
import { ALLOWED_BUSINESS_TYPES } from '../auth/auth.validation.js';
import { resolveTemplate } from './categoryTemplates.js';

const findCategoryRow = (businessType) =>
  prisma.businessCategory.findFirst({
    where: { businessType: { equals: businessType, mode: 'insensitive' } }
  });

/**
 * A business may pick a type that is either a built-in default or an admin-created
 * category, unless an admin has deactivated it.
 */
export const assertSelectableBusinessType = async (businessType) => {
  const requested = String(businessType || '').trim();
  if (!requested) throw new AppError('Business type is required', 400);
  const row = await findCategoryRow(requested);
  if (row) {
    if (row.isActive === false) throw new AppError(`"${requested}" is no longer offered. Choose another category.`, 400);
    return row.businessType;
  }
  const builtIn = ALLOWED_BUSINESS_TYPES.find((t) => t.toLowerCase() === requested.toLowerCase());
  if (builtIn) return builtIn;
  throw new AppError(`Unknown business type "${requested}". Choose one from the category list.`, 400);
};

/**
 * Checks an optional sub-type key against the sub-types offered by the business type.
 * Returns the canonical key, or null when none was given.
 */
export const assertSelectableSubType = async (businessType, subType) => {
  const requested = String(subType || '').trim();
  if (!requested) return null;
  const row = await findCategoryRow(String(businessType || '').trim());
  const template = resolveTemplate(row?.businessType || businessType, row?.config || null);
  const match = template.subTypes.find((s) => s.key.toLowerCase() === requested.toLowerCase());
  if (!match) throw new AppError(`"${requested}" is not a kind of business offered under "${businessType}".`, 400);
  return match.key;
};

/**
 * Checks a list of sub-type keys (a business can do several things inside its group).
 * Returns the canonical keys in the order given, without duplicates.
 */
export const assertSelectableSubTypes = async (businessType, subTypes) => {
  const keys = [];
  for (const requested of Array.isArray(subTypes) ? subTypes : []) {
    const key = await assertSelectableSubType(businessType, requested);
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
};
