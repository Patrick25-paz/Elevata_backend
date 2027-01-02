import productRepository from './product.repository.js';
import businessService from '../business/business.service.js';
import { AppError } from '../../utils/errors.js';
import { resolveProjectLink } from '../projects/project.service.js';

class ProductService {
  /**
   * Resolve businessId from authenticated user
   */
  async getBusinessId(userId) {
    const business = await businessService.getBusinessByUserId(userId);
    return business ? business.id : null;
  }

  /**
   * List all products for user's business
   */
  /** Returns the record when it belongs to the user's business; otherwise "not found". */
  async assertOwned(userId, record, notFoundMessage) {
    const businessId = await this.getBusinessId(userId);
    if (!record || !businessId || record.businessId !== businessId) {
      throw new AppError(notFoundMessage, 404);
    }
    return record;
  }

  async getProducts(userId) {
    const businessId = await this.getBusinessId(userId);
    if (!businessId) {
      return [];
    }
    return productRepository.findByBusinessId(businessId);
  }

  /**
   * Get single product by ID
   */
  async getProductById(userId, id) {
    const product = await productRepository.findById(id);
    return productRepository.findEditable(await this.assertOwned(userId, product, 'Product not found'));
  }

  /**
   * Create new product
   */
  async createProduct(userId, data) {
    const businessId = await this.getBusinessId(userId);
    const {
      name,
      description,
      unit = 'pcs',
      unitPrice = 0,
      costPrice = 0,
      stockQuantity = 0,
      reorderLevel = 5,
      category = 'General',
      sku
    } = data;

    if (!name || name.trim() === '') {
      throw new AppError('Product name is required', 400);
    }

    const qty = Number(stockQuantity) || 0;
    const reorder = Number(reorderLevel) || 5;
    let status = 'In Stock';
    if (qty <= 0) status = 'Out of Stock';
    else if (qty <= reorder) status = 'Low Stock';

    return productRepository.create({
      businessId,
      name: name.trim(),
      description: description?.trim() || null,
      unit: unit || 'pcs',
      unitPrice: Number(unitPrice) || 0,
      costPrice: Number(costPrice) || 0,
      stockQuantity: qty,
      reorderLevel: reorder,
      category: category?.trim() || 'General',
      sku: sku?.trim() || null,
      status
    });
  }

  /**
   * Update existing product
   */
  async updateProduct(userId, id, data) {
    const existing = await this.assertOwned(userId, await productRepository.findById(id), 'Product not found');

    const number = (value, label) => {
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) throw new AppError(`${label} must be zero or more`, 400);
      return parsed;
    };

    // Stock comes from creation, purchases and sales; only what was entered at creation can be corrected.
    if ((data.stockQuantity !== undefined || data.costPrice !== undefined) && !data.opening && !data.addedCost) {
      throw new AppError('Stock and cost cannot be changed directly. Refresh the page and edit the product in Business stock.', 400);
    }

    const updatePayload = {
      ...(data.name && { name: data.name.trim() }),
      ...(data.description !== undefined && { description: data.description?.trim() || null }),
      ...(data.unit && { unit: data.unit }),
      ...(data.unitPrice !== undefined && { unitPrice: Number(data.unitPrice) }),
      ...(data.reorderLevel !== undefined && { reorderLevel: Number(data.reorderLevel) }),
      ...(data.category && { category: data.category.trim() }),
      ...(data.sku !== undefined && { sku: data.sku?.trim() || null })
    };
    const addedCost = data.addedCost && {
      amount: number(data.addedCost.amount, 'Added cost'),
      purchaseId: data.addedCost.purchaseId ? String(data.addedCost.purchaseId) : null
    };

    const opening = data.opening && {
      ...(data.opening.quantity !== undefined && { quantity: number(data.opening.quantity, 'Quantity') }),
      ...(data.opening.cost !== undefined && { cost: number(data.opening.cost, 'Cost') })
    };

    return productRepository.update(existing, updatePayload, { opening, addedCost });
  }

  /**
   * Delete product
   */
  async deleteProduct(userId, id) {
    const product = await this.assertOwned(userId, await productRepository.findById(id), 'Product not found');
    return productRepository.delete(product);
  }

  /**
   * Record Stock Intake / Restock with line items snapshot
   */
  async recordStockIntake(userId, payload) {
    const businessId = await this.getBusinessId(userId);
    const { supplier, items, invoiceNumber, notes, date, projectId, milestoneId } = payload;

    if (!items || !Array.isArray(items) || items.length === 0) {
      throw new AppError('At least one item is required for stock intake', 400);
    }

    // Optional link to an open project / milestone (e.g. raw materials bought for it).
    const link = await resolveProjectLink(businessId, projectId, milestoneId);
    return productRepository.createStockIntake(businessId, supplier, items, invoiceNumber, notes, date, link);
  }

  /**
   * Get all stock intake history
   */
  async getStockIntakes(userId) {
    const businessId = await this.getBusinessId(userId);
    if (!businessId) return [];
    return productRepository.findStockIntakes(businessId);
  }

  /**
   * Delete stock intake record and take its quantities back out of stock
   */
  async deleteStockIntake(userId, id) {
    await this.assertOwned(userId, await productRepository.findStockIntakeById(id), 'Stock intake record not found');
    return productRepository.deleteStockIntake(id);
  }
}

export default new ProductService();
