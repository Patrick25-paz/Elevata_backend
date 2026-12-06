import opportunityRepository from './opportunity.repository.js';
import categoryRepository from '../categories/category.repository.js';
import {
  isDataUrl,
  decodeDataUrl,
  uploadBuffer,
  deleteByPublicUrl,
  keyFromPublicUrl
} from '../../utils/r2Storage.js';

// Same limits the publish form enforces client-side.
const BANNER_MAX_BYTES = 5 * 1024 * 1024;
const GUIDE_DOC_MAX_BYTES = 25 * 1024 * 1024;
const BANNER_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml']);
const GUIDE_DOC_EXT = /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt)$/i;

const badRequest = (message) => {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
};

const extFor = (type) => ({
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/webp': '.webp', 'image/svg+xml': '.svg'
}[type] || '');

/** Upload an embedded banner data URL to R2; pass through anything that is already a URL. */
const storeBanner = async (value) => {
  if (!isDataUrl(value)) return value;
  const { buffer, contentType } = decodeDataUrl(value);
  if (!BANNER_TYPES.has(contentType)) throw badRequest('Banner must be a PNG, JPG, WEBP or SVG image.');
  if (buffer.length > BANNER_MAX_BYTES) throw badRequest('Banner image exceeds the 5MB limit.');
  const { url } = await uploadBuffer({
    buffer,
    folder: 'opportunities/banners',
    fileName: `banner${extFor(contentType)}`,
    contentType
  });
  return url;
};

/** Upload an embedded guide document (fileData data URL) to R2 and keep only its public URL. */
const storeGuideDocument = async (doc) => {
  if (!doc || typeof doc !== 'object' || !isDataUrl(doc.fileData)) return doc;
  const { buffer, contentType } = decodeDataUrl(doc.fileData);
  if (buffer.length > GUIDE_DOC_MAX_BYTES) throw badRequest('Guide document exceeds the 25MB limit.');
  const name = doc.name || 'guide-document';
  if (!GUIDE_DOC_EXT.test(name)) throw badRequest('Guide document must be a PDF, Word, Excel, PowerPoint or text file.');
  const type = doc.type || contentType;
  const { url, size } = await uploadBuffer({ buffer, folder: 'opportunities/guides', fileName: name, contentType: type });
  const { fileData: _omit, ...rest } = doc;
  return { ...rest, name, size, type, url, uploadedAt: doc.uploadedAt || new Date().toISOString() };
};

/**
 * Move every embedded file in an opportunity's metadata/guideDocument to R2.
 * Returns the new values plus the public URLs it uploaded (for rollback on failure).
 */
const storeOpportunityMedia = async ({ metadata, guideDocument }) => {
  const uploaded = [];
  const track = (before, after) => {
    if (after && after !== before && keyFromPublicUrl(after)) uploaded.push(after);
    return after;
  };
  try {
    const nextMeta = metadata && typeof metadata === 'object' ? { ...metadata } : metadata;
    if (nextMeta && typeof nextMeta === 'object') {
      if (isDataUrl(nextMeta.bannerImage)) {
        nextMeta.bannerImage = track(null, await storeBanner(nextMeta.bannerImage));
      }
      if (isDataUrl(nextMeta.imageUrl)) {
        nextMeta.imageUrl = nextMeta.imageUrl === metadata.bannerImage
          ? nextMeta.bannerImage
          : track(null, await storeBanner(nextMeta.imageUrl));
      }
    }

    // The form sends the same guide document at the top level and inside metadata: upload it once.
    let nextGuide = guideDocument;
    if (nextGuide && isDataUrl(nextGuide.fileData)) {
      nextGuide = await storeGuideDocument(nextGuide);
      track(null, nextGuide.url);
    }
    if (nextMeta && typeof nextMeta === 'object' && nextMeta.guideDocument && isDataUrl(nextMeta.guideDocument.fileData)) {
      if (guideDocument && nextMeta.guideDocument.fileData === guideDocument.fileData) {
        nextMeta.guideDocument = nextGuide;
      } else {
        nextMeta.guideDocument = await storeGuideDocument(nextMeta.guideDocument);
        track(null, nextMeta.guideDocument.url);
      }
    }
    return { metadata: nextMeta, guideDocument: nextGuide, uploaded };
  } catch (error) {
    await Promise.all(uploaded.map(deleteByPublicUrl));
    throw error;
  }
};

/** Public R2 URLs referenced by an opportunity's media fields. */
const mediaUrlsOf = (metadata) => {
  const meta = metadata && typeof metadata === 'object' ? metadata : {};
  return [meta.bannerImage, meta.imageUrl, meta.guideDocument?.url].filter((url) => keyFromPublicUrl(url));
};

/** Admins manage every opportunity; an institution only the ones it published. */
function assertCanManage(opportunity, user) {
  const allowed = opportunity && (user?.role === 'ADMIN' || (opportunity.authorId && opportunity.authorId === user?.id));
  if (!allowed) {
    const error = new Error('Opportunity not found');
    error.statusCode = 404;
    throw error;
  }
}

class OpportunityService {

  /**
   * Get all opportunities.
   */
  async getAllOpportunities(filters = {}) {
    return opportunityRepository.findAll(filters);
  }

  /**
   * Get a single opportunity by ID.
   */
  async getOpportunityById(id) {
    const item = await opportunityRepository.findById(id);
    if (!item) {
      const err = new Error('Opportunity not found');
      err.statusCode = 404;
      throw err;
    }
    return item;
  }

  /**
   * Create a new opportunity in the database.
   */
  async createOpportunity(payload, user = {}) {
    const {
      title,
      institution,
      category,
      description,
      benefits,
      deadline,
      maxFunding,
      sectors,
      categoryId,
      minAge,
      minRevenue,
      minHealthScore,
      minReadinessScore,
      registrationRequired,
      taxCompliance,
      collateralRequired,
      requiredDocs,
      metadata
    } = payload;

    if (!title || !institution || !category || !deadline) {
      const error = new Error('Title, institution, category, and deadline are required');
      error.statusCode = 400;
      throw error;
    }

    // Ensure categoryId is resolved if sector is provided
    let finalCategoryId = categoryId || null;
    let finalSectors = Array.isArray(sectors) ? sectors : [];

    if (!finalCategoryId && finalSectors.length > 0) {
      const matchingCat = await categoryRepository.findByBusinessType(finalSectors[0]);
      if (matchingCat) {
        finalCategoryId = matchingCat.id;
      }
    }

    const media = await storeOpportunityMedia({
      metadata,
      guideDocument: payload.guideDocument || metadata?.guideDocument || null
    });

    const newOppData = {
      title: title.trim(),
      institution: institution.trim(),
      category: category.trim(),
      description: description ? description.trim() : `${category} opportunity for growing businesses.`,
      benefits: benefits ? benefits.trim() : null,
      deadline,
      maxFunding: maxFunding || 'Flexible',
      sectors: finalSectors,
      categoryId: finalCategoryId,
      minAge: Number(minAge) || 0,
      minRevenue: Number(minRevenue) || 0,
      minHealthScore: Number(minHealthScore) || 0,
      minReadinessScore: Number(minReadinessScore) || 0,
      registrationRequired: Boolean(registrationRequired),
      taxCompliance: Boolean(taxCompliance),
      collateralRequired: Boolean(collateralRequired),
      requiredDocs: Array.isArray(requiredDocs) ? requiredDocs : [],
      metadata: {
        ...(media.metadata && typeof media.metadata === 'object' ? media.metadata : {}),
        guideDocument: media.guideDocument || null,
        videoUrl: payload.videoUrl || metadata?.videoUrl || null
      },
      authorId: user?.id || null,
      views: 0,
      saved: 0,
      applicationsCount: 0,
      status: 'Active'
    };

    try {
      return await opportunityRepository.create(newOppData);
    } catch (error) {
      await Promise.all(media.uploaded.map(deleteByPublicUrl));
      throw error;
    }
  }

  /**
   * Update an opportunity.
   */
  async updateOpportunity(id, payload, user) {
    const existing = await opportunityRepository.findById(id);
    assertCanManage(existing, user);

    const {
      guideDocument: rawGuideDocument,
      videoUrl,
      metadata: rawMetadata,
      ...directFields
    } = payload;

    const media = await storeOpportunityMedia({ metadata: rawMetadata, guideDocument: rawGuideDocument });
    const metadata = media.metadata;
    const guideDocument = rawGuideDocument === undefined ? undefined : media.guideDocument;

    const updateData = {
      ...directFields,
      ...(guideDocument !== undefined || videoUrl !== undefined || metadata !== undefined
        ? {
            metadata: {
              ...(existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}),
              ...(metadata && typeof metadata === 'object' ? metadata : {}),
              ...(guideDocument !== undefined ? { guideDocument } : {}),
              ...(videoUrl !== undefined ? { videoUrl } : {})
            }
          }
        : {})
    };

    let updated;
    try {
      updated = await opportunityRepository.update(id, updateData);
    } catch (error) {
      await Promise.all(media.uploaded.map(deleteByPublicUrl));
      throw error;
    }

    // Remove R2 files that were replaced or removed by this update.
    if (updateData.metadata) {
      const stillUsed = new Set(mediaUrlsOf(updateData.metadata));
      await Promise.all(mediaUrlsOf(existing.metadata).filter((url) => !stillUsed.has(url)).map(deleteByPublicUrl));
    }
    return updated;
  }

  /**
   * Delete an opportunity.
   */
  async deleteOpportunity(id, user) {
    const existing = await opportunityRepository.findById(id);
    assertCanManage(existing, user);
    await opportunityRepository.delete(id);
    if (existing) await Promise.all(mediaUrlsOf(existing.metadata).map(deleteByPublicUrl));
    return { success: true, id };
  }
}

export default new OpportunityService();
