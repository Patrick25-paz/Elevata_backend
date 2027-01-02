import prisma from '../../config/prisma.js';
import { AppError } from '../../utils/errors.js';
import {
  BATCH_TRANSACTION,
  addBatch,
  addCostToBatches,
  editOpeningStock,
  openBatches,
  openingStock,
  removePurchase,
  saveStock
} from './stockBatches.js';

/** True when the product was ever purchased or sold; lines typed without picking the product count by name. */
const hasHistory = async (tx, product) => {
  const sameProduct = {
    OR: [{ productId: product.id }, { productId: null, productName: { equals: product.name, mode: 'insensitive' } }]
  };
  const purchase = await tx.inventoryTransactionItem.findFirst({
    where: { ...sameProduct, transaction: { businessId: product.businessId } },
    select: { id: true }
  });
  if (purchase) return true;
  const sale = await tx.saleTransactionItem.findFirst({
    where: { ...sameProduct, sale: { businessId: product.businessId } },
    select: { id: true }
  });
  return Boolean(sale);
};

class ProductRepository {
  /**
   * Find all products for a given business
   */
  async findByBusinessId(businessId) {
    return prisma.product.findMany({
      where: { businessId },
      orderBy: { createdAt: 'desc' }
    });
  }

  /**
   * Find product by ID
   */
  async findById(id) {
    return prisma.product.findUnique({
      where: { id }
    });
  }

  /**
   * Create a new product
   */
  async create(data) {
    return prisma.product.create({
      data
    });
  }

  /**
   * A product with what can still be changed: the stock entered when it was created
   * (`opening`), and whether it has purchases or sales (`hasHistory`).
   */
  async findEditable(existing) {
    return prisma.$transaction(async (tx) => {
      const { product, batches } = await openBatches(tx, existing.id, existing.businessId);
      const { quantity, sold, cost, costLocked } = await openingStock(tx, product, batches);
      return { ...product, opening: { quantity, sold, cost, costLocked }, hasHistory: await hasHistory(tx, product) };
    }, BATCH_TRANSACTION);
  }

  /**
   * Update an existing product. `opening` ({ quantity, cost }) corrects the stock entered at creation;
   * `addedCost` ({ amount, purchaseId }) adds a bring-in cost to the units left from a purchase.
   */
  async update(existing, data, { opening, addedCost } = {}) {
    return prisma.$transaction(async (tx) => {
      const { product, batches } = await openBatches(tx, existing.id, existing.businessId);
      if (data.unit && data.unit !== product.unit && (await hasHistory(tx, product))) {
        throw new AppError('The unit cannot be changed: this product already has purchases or sales.', 409);
      }
      const costChanged = opening ? await editOpeningStock(tx, product, batches, opening) : false;
      if (addedCost) await addCostToBatches(tx, batches, addedCost.amount, addedCost.purchaseId);
      return saveStock(tx, costChanged ? { ...product, costPrice: opening.cost } : product, batches, data);
    }, BATCH_TRANSACTION);
  }

  /**
   * Delete a product that was never purchased or sold
   */
  async delete(existing) {
    return prisma.$transaction(async (tx) => {
      const { product } = await openBatches(tx, existing.id, existing.businessId);
      if (await hasHistory(tx, product)) {
        throw new AppError(`"${product.name}" cannot be deleted because it has purchases or sales.`, 409);
      }
      return tx.product.delete({ where: { id: product.id } });
    }, BATCH_TRANSACTION);
  }

  /**
   * Create stock intake transaction with copied line items
   */
  async createStockIntake(businessId, supplier, items, invoiceNumber, notes, date, link = {}) {
    const totalAmount = items.reduce((sum, item) => sum + (Number(item.quantity) * Number(item.unitPrice)), 0);

    return prisma.$transaction(async (tx) => {
      // 1. Create intake record with copied snapshot items
      const transaction = await tx.inventoryTransaction.create({
        data: {
          businessId,
          supplier: supplier || 'General Supplier',
          invoiceNumber,
          totalAmount,
          notes,
          // Only sent when linked, so unlinked purchases work before the projects migration is applied.
          ...(link.projectId ? { projectId: link.projectId, milestoneId: link.milestoneId || null } : {}),
          ...(date ? { createdAt: new Date(date) } : {}),
          items: {
            create: items.map(item => ({
              productId: item.productId || null,
              productName: item.productName || item.name,
              unit: item.unit || 'pcs',
              quantity: Number(item.quantity) || 1,
              unitPrice: Number(item.unitPrice) || 0,
              total: (Number(item.quantity) || 1) * (Number(item.unitPrice) || 0)
            }))
          }
        },
        include: { items: true }
      });

      // 2. Each purchased product gets a new batch at its purchase price
      for (const item of items) {
        const quantity = Number(item.quantity) || 0;
        if (!item.productId || quantity <= 0) continue;
        // Only adjust stock of this business's own products.
        const stock = await openBatches(tx, item.productId, businessId);
        if (!stock) continue;
        await addBatch(tx, stock.batches, {
          productId: item.productId,
          purchaseId: transaction.id,
          quantity,
          unitCost: item.unitPrice,
          source: 'purchase',
          receivedAt: date
        });
        await saveStock(tx, stock.product, stock.batches);
      }

      return transaction;
    }, BATCH_TRANSACTION);
  }

  /**
   * Find inventory transactions for a business
   */
  async findStockIntakes(businessId) {
    return prisma.inventoryTransaction.findMany({
      where: { businessId },
      include: { items: true },
      orderBy: { createdAt: 'desc' }
    });
  }

  /**
   * Find a stock intake transaction by ID
   */
  async findStockIntakeById(id) {
    return prisma.inventoryTransaction.findUnique({ where: { id } });
  }

  /**
   * Delete a stock intake transaction and take its quantities back out of stock.
   * Stock never goes below zero (some of the units may already be sold).
   */
  async deleteStockIntake(id) {
    return prisma.$transaction(async (tx) => {
      // Deleting first means a repeated request fails here instead of reducing stock twice.
      const intake = await tx.inventoryTransaction.delete({
        where: { id },
        include: { items: true }
      });

      for (const item of intake.items) {
        if (!item.productId) continue;
        // Only adjust stock of this business's own products.
        const stock = await openBatches(tx, item.productId, intake.businessId);
        if (!stock) continue;
        await removePurchase(tx, stock.batches, intake.id, Number(item.quantity) || 0);
        await saveStock(tx, stock.product, stock.batches);
      }
      await tx.stockBatch.deleteMany({ where: { purchaseId: intake.id } });

      return intake;
    }, BATCH_TRANSACTION);
  }
}

export default new ProductRepository();
