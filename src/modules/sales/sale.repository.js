import prisma from '../../config/prisma.js';
import { AppError } from '../../utils/errors.js';

/** Units of things that are done or prepared on demand, so they are never counted in stock. */
const UNSTOCKED_UNITS = new Set([
  'service', 'session', 'job', 'hour', 'day', 'week', 'month', 'event', 'trip', 'km', 'seat', 'parcel',
  'room-night', 'plate', 'transaction', 'deal', 'stage', 'lump sum'
]);

/** Decimal leftovers smaller than this count as zero (e.g. 0.3 - 0.1 - 0.2). */
const ROUNDING = 1e-6;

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
   * Reduce stock for each line linked to one of this business's products.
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
      const prod = item.productId ? await tx.product.findUnique({ where: { id: item.productId } }) : null;
      // Only adjust stock of this business's own products.
      if (!prod || prod.businessId !== businessId) {
        result.push(item);
        continue;
      }

      // Decrement first: the row stays locked, so two sales at once cannot both take the last units.
      const updated = await tx.product.update({
        where: { id: prod.id },
        data: { stockQuantity: { decrement: quantity } }
      });
      const left = Number(updated.stockQuantity);
      const isStocked =
        tracksStock && item.details?.lineType !== 'labour' && !UNSTOCKED_UNITS.has(String(prod.unit || '').toLowerCase());
      if (isStocked && left < -ROUNDING) {
        const available = Math.max(0, Math.round((left + quantity + (takenBefore.get(prod.id) || 0)) * 100) / 100);
        throw new AppError(`Not enough stock: only ${available} ${prod.unit} of ${prod.name} available.`, 409);
      }

      const newQty = left < ROUNDING ? 0 : left;
      let status = 'In Stock';
      if (newQty <= 0) status = 'Out of Stock';
      else if (newQty <= (prod.reorderLevel || 5)) status = 'Low Stock';
      await tx.product.update({ where: { id: prod.id }, data: { stockQuantity: newQty, status } });

      takenBefore.set(prod.id, (takenBefore.get(prod.id) || 0) + quantity);
      const taken = left < -ROUNDING ? Math.max(0, left + quantity) : quantity;
      result.push(taken === quantity ? item : { ...item, details: { ...(item.details || {}), stockTaken: taken } });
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
              details: item.details || undefined
            }))
          }
        },
        include: { items: true }
      });

      return sale;
    });
  }

  /**
   * Delete sale record and put its items back in stock
   */
  async deleteSale(id) {
    return prisma.$transaction(async (tx) => {
      // Deleting first means a repeated request fails here instead of adding stock twice.
      const sale = await tx.saleTransaction.delete({
        where: { id },
        include: { items: true }
      });

      for (const item of sale.items) {
        if (!item.productId) continue;
        const prod = await tx.product.findUnique({ where: { id: item.productId } });
        // Only adjust stock of this business's own products.
        if (!prod || prod.businessId !== sale.businessId) continue;

        const newQty = Number(prod.stockQuantity) + (Number(item.details?.stockTaken ?? item.quantity) || 0);
        let status = 'In Stock';
        if (newQty <= 0) status = 'Out of Stock';
        else if (newQty <= (prod.reorderLevel || 5)) status = 'Low Stock';

        await tx.product.update({
          where: { id: prod.id },
          data: { stockQuantity: newQty, status }
        });
      }

      return sale;
    });
  }
}

export default new SaleRepository();
