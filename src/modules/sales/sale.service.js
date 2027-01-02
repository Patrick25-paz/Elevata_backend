import saleRepository from './sale.repository.js';
import businessService from '../business/business.service.js';
import categoryService from '../categories/category.service.js';
import { AppError } from '../../utils/errors.js';

const LINE_TYPES = ['labour', 'part', 'other'];
const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

/**
 * Revenue-model details are a flat object of short text / number values
 * (see frontend lib/saleModels.ts). Anything else is rejected.
 */
const cleanSaleDetails = (details) => {
  if (details === undefined || details === null) return undefined;
  if (!isPlainObject(details)) throw new AppError('Sale details must be an object', 400);
  const out = {};
  for (const [key, value] of Object.entries(details)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)) throw new AppError(`Invalid sale detail "${key}"`, 400);
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new AppError(`Sale detail "${key}" must be a valid number`, 400);
      out[key] = value;
    } else if (typeof value === 'string') {
      out[key] = value.trim().slice(0, 300);
    } else {
      throw new AppError(`Sale detail "${key}" must be text or a number`, 400);
    }
  }
  if (Object.keys(out).length > 30) throw new AppError('Too many sale details', 400);
  return Object.keys(out).length ? out : undefined;
};

const cleanItemDetails = (details) => {
  if (!isPlainObject(details)) return undefined;
  return LINE_TYPES.includes(details.lineType) ? { lineType: details.lineType } : undefined;
};

class SaleService {
  /**
   * Resolve businessId from authenticated user
   */
  async getBusinessId(userId) {
    const business = await businessService.getBusinessByUserId(userId);
    return business ? business.id : null;
  }

  /**
   * List all sales for user's business
   */
  async getSales(userId) {
    const businessId = await this.getBusinessId(userId);
    if (!businessId) return [];
    return saleRepository.findByBusinessId(businessId);
  }

  /**
   * Get single sale by ID
   */
  async getSaleById(userId, id) {
    const sale = await saleRepository.findById(id);
    const businessId = await this.getBusinessId(userId);
    if (!sale || !businessId || sale.businessId !== businessId) {
      throw new AppError('Sale record not found', 404);
    }
    return sale;
  }

  /**
   * Record new sale with snapshot line items and stock decrement
   */
  async recordSale(userId, payload) {
    const business = await businessService.getBusinessByUserId(userId);
    const { customer, items } = payload;

    if (!customer || customer.trim() === '') {
      throw new AppError('Customer / Buyer name is required', 400);
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      throw new AppError('At least one line item is required for a sale', 400);
    }

    // Validate valid quantities
    const validItems = items.filter(
      item => (item.productName || item.product) && Number(item.quantity) > 0 && Number(item.unitPrice || item.price) >= 0
    );

    if (validItems.length === 0) {
      throw new AppError('Please specify valid products with positive quantity and unit price', 400);
    }

    // Service businesses do not keep stock, so their sales are never refused for lack of it.
    const { template } = await categoryService.getTemplateFor(business.businessType, business.businessSubType);

    return saleRepository.createSale(business.id, {
      ...payload,
      details: cleanSaleDetails(payload.details),
      items: validItems.map(({ costTotal, costBatches, ...item }) => ({ ...item, details: cleanItemDetails(item.details) }))
    }, { tracksStock: template.tracksStock !== false });
  }

  /**
   * Delete sale record and put its items back in stock
   */
  async deleteSale(userId, id) {
    await this.getSaleById(userId, id);
    return saleRepository.deleteSale(id);
  }
}

export default new SaleService();
