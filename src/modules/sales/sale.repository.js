import prisma from '../../config/prisma.js';
import { AppError } from '../../utils/errors.js';
import {
  BATCH_TRANSACTION,
  ROUNDING,
  costOf,
  openBatches,
  returnToBatches,
  saveStock,
  takeFromBatches
} from '../inventory/stockBatches.js';

/** Units of things that are done or prepared on demand, so they are never counted in stock. */
const UNSTOCKED_UNITS = new Set([
  'service', 'session', 'job', 'hour', 'day', 'week', 'month', 'event', 'trip', 'km', 'seat', 'parcel',
  'room-night', 'plate', 'transaction', 'deal', 'stage', 'lump sum'
]);

class SaleRepository {
  /**
   * Find all sales for a business
   */
  async findByBusinessId(businessId) {
    return prisma.saleTransaction.findMany({
      where: { businessId },
      include: {
        items: true
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  /**
   * Find single sale by ID
   */
  async findById(id) {
    return prisma.saleTransaction.findUnique({
      where: { id },
      include: { items: true }
    });
  }

  /**
   * Reduce stock for each line linked to one of this business's products, oldest batch first,
   * and keep what those units cost on the line (`costTotal`, `costBatches`).
   * A line larger than the available stock is refused, unless it is not a stocked
   * item (service businesses, labour, or units such as "session"); those stop at zero.
   * When less than the sold quantity was taken, the line keeps `stockTaken` so that
   * deleting the sale returns exactly that amount.
   */
  async takeStock(tx, businessId, items, tracksStock) {
    const takenBefore = new Map();
    const result = [];
    for (const item of items) {
      const quantity = Number(item.quantity) || 0;
      // Only adjust stock of this business's own products.
      const stock = item.productId ? await openBatches(tx, item.productId, businessId) : null;
      if (!stock) {
        result.push(item);
        continue;
      }

      const { product, batches } = stock;
      const held = batches.reduce((sum, batch) => sum + batch.remaining, 0);
      const isLabour = item.details?.lineType === 'labour';
      const isStocked = tracksStock && !isLabour && !UNSTOCKED_UNITS.has(String(product.unit || '').toLowerCase());
      if (isStocked && quantity > held + ROUNDING) {
        const available = Math.round((held + (takenBefore.get(product.id) || 0)) * 100) / 100;
        throw new AppError(`Not enough stock: only ${available} ${product.unit} of ${product.name} available.`, 409);
      }

      const used = await takeFromBatches(tx, batches, quantity);
      await saveStock(tx, product, batches);

      takenBefore.set(product.id, (takenBefore.get(product.id) || 0) + quantity);
      const taken = quantity > held + ROUNDING ? held : quantity;
      result.push({
        ...item,
        ...(taken === quantity ? {} : { details: { ...(item.details || {}), stockTaken: taken } }),
        costTotal: isLabour ? null : costOf(used, quantity),
        costBatches: used.length ? used : undefined
      });
    }
    return result;
  }

  /**
   * Create sale transaction with copied line items snapshot and stock decrement
   */
  async createSale(businessId, payload, { tracksStock = true } = {}) {
    const { customer, customerContact, invoiceNumber, paymentStatus, paymentMethod, notes, items } = payload;

    const totalAmount = items.reduce(
      (sum, item) => sum + (Number(item.quantity) * Number(item.unitPrice)),
      0
    );

    return prisma.$transaction(async (tx) => {
      // 1. Take the sold quantities out of stock (throws when there is not enough)
      const soldItems = await this.takeStock(tx, businessId, items, tracksStock);

      // 2. Create Sale record with copied snapshot line items
      const sale = await tx.saleTransaction.create({
        data: {
          businessId,
          customer: customer || 'General Buyer',
          customerContact: customerContact || null,
          invoiceNumber: invoiceNumber || `INV-${Date.now().toString().slice(-6)}`,
          totalAmount,
          paymentStatus: paymentStatus || 'Completed',
          paymentMethod: paymentMethod || 'Cash',
          notes: notes || null,
          details: payload.details || undefined,
          ...(payload.date ? { createdAt: new Date(payload.date) } : {}),
          items: {
            create: soldItems.map(item => ({
              productId: item.productId || null,
              productName: item.productName || item.product,
              unit: item.unit || 'pcs',
              quantity: Number(item.quantity) || 1,
              unitPrice: Number(item.unitPrice || item.price) || 0,
              total: (Number(item.quantity) || 1) * (Number(item.unitPrice || item.price) || 0),
              details: item.details || undefined,
              costTotal: item.costTotal ?? null,
              costBatches: item.costBatches
            }))
          }
        },
        include: { items: true }
      });

      return sale;
    }, BATCH_TRANSACTION);
  }

  /**
   * Delete sale record and put its items back in stock
   */
  async deleteSale(id) {
    return prisma.$transaction(async (tx) => {
      // Batches are opened while the sale still exists, so that its units count as sold stock.
      const lines = await tx.saleTransactionItem.findMany({
        where: { saleId: id, productId: { not: null } },
        select: { productId: true, sale: { select: { businessId: true } } }
      });
      for (const line of lines) await openBatches(tx, line.productId, line.sale.businessId);

      // Deleting before the stock changes means a repeated request fails here instead of adding stock twice.
      const sale = await tx.saleTransaction.delete({
        where: { id },
        include: { items: true }
      });

      for (const item of sale.items) {
        if (!item.productId) continue;
        // Only adjust stock of this business's own products.
        const stock = await openBatches(tx, item.productId, sale.businessId);
        if (!stock) continue;
        await returnToBatches(tx, stock.product, stock.batches, Number(item.details?.stockTaken ?? item.quantity) || 0, item);
        await saveStock(tx, stock.product, stock.batches);
      }

      return sale;
    }, BATCH_TRANSACTION);
  }
}

export default new SaleRepository();
