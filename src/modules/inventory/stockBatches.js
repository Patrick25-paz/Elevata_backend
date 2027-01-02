/**
 * Stock batches: every delivery of a product keeps its own unit cost, and sales use
 * up the oldest units first (FIFO). `Product.stockQuantity` stays the quantity on hand and
 * `Product.costPrice` is the average cost of the units still in stock, so that
 * stockQuantity x costPrice is the real value of the stock.
 *
 * Every function takes the running transaction; call `openBatches` first, which locks the product.
 */

import { AppError } from '../../utils/errors.js';

/** Decimal leftovers smaller than this count as zero (e.g. 0.3 - 0.1 - 0.2). */
export const ROUNDING = 1e-6;

/** Options for the transactions that use batches: a long sale makes several queries per line. */
export const BATCH_TRANSACTION = { maxWait: 10000, timeout: 30000 };

const round = (value, digits = 6) => Number(Number(value).toFixed(digits));
const sumRemaining = (batches) => batches.reduce((sum, batch) => sum + batch.remaining, 0);

export const stockStatus = (quantity, reorderLevel) => {
  if (quantity <= 0) return 'Out of Stock';
  return quantity <= (reorderLevel || 5) ? 'Low Stock' : 'In Stock';
};

/** Opening stock was there before any purchase; the rest goes by date received, then by order of entry. */
const oldestFirst = (a, b) =>
  Number(b.source === 'opening') - Number(a.source === 'opening') ||
  a.receivedAt - b.receivedAt ||
  a.createdAt - b.createdAt;

/** Average cost of the units left, ignoring units whose cost is unknown. Null when nothing has a cost. */
export const averageCost = (batches) => {
  const priced = batches.filter((batch) => batch.unitCost > 0 && batch.remaining > ROUNDING);
  const units = sumRemaining(priced);
  return units > 0 ? round(priced.reduce((sum, batch) => sum + batch.remaining * batch.unitCost, 0) / units, 4) : null;
};

export const addBatch = async (tx, batches, { productId, quantity, sold = 0, unitCost, source, purchaseId = null, receivedAt }) => {
  const batch = await tx.stockBatch.create({
    data: {
      productId,
      purchaseId,
      source,
      unitCost: Number(unitCost) || 0,
      quantity: round(quantity + sold),
      remaining: round(quantity),
      ...(receivedAt ? { receivedAt: new Date(receivedAt) } : {})
    }
  });
  batches.push(batch);
  batches.sort(oldestFirst);
};

/** Takes units out of the oldest batches (or `first`, when given) and returns where they came from. */
export const takeFromBatches = async (tx, batches, quantity, first = () => false) => {
  const used = [];
  let left = quantity;
  for (const batch of [...batches.filter(first), ...batches.filter((b) => !first(b))]) {
    if (left <= ROUNDING) break;
    const taken = Math.min(batch.remaining, left);
    if (taken <= ROUNDING) continue;
    const remaining = round(batch.remaining - taken);
    batch.remaining = remaining < ROUNDING ? 0 : remaining;
    left -= taken;
    await tx.stockBatch.update({ where: { id: batch.id }, data: { remaining: batch.remaining } });
    used.push({ batchId: batch.id, quantity: round(taken), unitCost: batch.unitCost });
  }
  return used;
};

/** What a line took out of stock. */
const soldQuantity = (item) => Number(item.details?.stockTaken ?? item.quantity) || 0;

/** First batch of a product: the stock held now, plus what was already sold before batches existed. */
const addOpeningBatch = async (tx, product, batches) => {
  const sales = await tx.saleTransactionItem.findMany({
    where: { productId: product.id, sale: { businessId: product.businessId } },
    select: { quantity: true, details: true }
  });
  await addBatch(tx, batches, {
    productId: product.id,
    quantity: Math.max(0, Number(product.stockQuantity) || 0),
    sold: sales.reduce((sum, item) => sum + soldQuantity(item), 0),
    unitCost: product.costPrice,
    source: 'opening',
    receivedAt: product.createdAt
  });
};

/** Makes the batches add up to `stockQuantity`, in case it was changed elsewhere. */
const matchQuantity = async (tx, product, batches) => {
  const difference = Math.max(0, Number(product.stockQuantity) || 0) - sumRemaining(batches);
  if (difference > ROUNDING) {
    await addBatch(tx, batches, { productId: product.id, quantity: difference, unitCost: product.costPrice, source: 'adjustment' });
  } else if (difference < -ROUNDING) {
    await takeFromBatches(tx, batches, -difference);
  }
};

/** Locks the product and returns it with its batches, oldest first. Null when it does not belong to the business. */
export const openBatches = async (tx, productId, businessId) => {
  // Two sales at once must not both take the last units of a batch.
  await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
  const product = await tx.product.findUnique({ where: { id: productId } });
  if (!product || product.businessId !== businessId) return null;
  const batches = await tx.stockBatch.findMany({ where: { productId, OR: [{ remaining: { gt: 0 } }, { source: 'opening' }] } });
  if (batches.some((batch) => batch.source === 'opening')) {
    batches.sort(oldestFirst);
    await matchQuantity(tx, product, batches);
  } else {
    await addOpeningBatch(tx, product, batches);
  }
  return { product, batches };
};

/** Saves the quantity, status and average cost that result from the batches. */
export const saveStock = (tx, product, batches, data = {}) => {
  const quantity = round(sumRemaining(batches));
  return tx.product.update({
    where: { id: product.id },
    data: {
      ...data,
      stockQuantity: quantity,
      // With nothing left, the last known cost is kept.
      costPrice: averageCost(batches) ?? product.costPrice,
      status: stockStatus(quantity, data.reorderLevel ?? product.reorderLevel)
    }
  });
};

/**
 * The stock entered when the product was created. Purchases recorded before batches existed are
 * mixed into the opening batch, so their units are left out here and its cost cannot be told apart.
 */
export const openingStock = async (tx, product, batches) => {
  const batch = batches.find((b) => b.source === 'opening');
  const [purchased, purchaseBatches] = await Promise.all([
    tx.inventoryTransactionItem.findMany({
      where: { productId: product.id, transaction: { businessId: product.businessId } },
      select: { transactionId: true, quantity: true }
    }),
    tx.stockBatch.findMany({ where: { productId: product.id, purchaseId: { not: null } }, select: { purchaseId: true } })
  ]);
  const withBatch = new Set(purchaseBatches.map((b) => b.purchaseId));
  const mixed = purchased.filter((item) => !withBatch.has(item.transactionId));
  const quantity = round(Math.max(0, batch.quantity - mixed.reduce((sum, item) => sum + item.quantity, 0)));
  return {
    batch,
    quantity,
    sold: round(Math.min(quantity, Math.max(0, batch.quantity - batch.remaining))),
    cost: batch.unitCost,
    costLocked: mixed.length > 0
  };
};

/** Corrects the quantity and cost entered when the product was created. Purchased units are never touched. */
export const editOpeningStock = async (tx, product, batches, { quantity, cost }) => {
  const opening = await openingStock(tx, product, batches);
  const { batch } = opening;
  if (quantity !== undefined) {
    if (quantity < opening.sold - ROUNDING) {
      throw new AppError(`${opening.sold} ${product.unit} of this stock are already sold, so the quantity cannot be less than ${opening.sold}.`, 409);
    }
    const change = quantity - opening.quantity;
    if (change < -batch.remaining - ROUNDING) {
      throw new AppError(`Only ${batch.remaining} ${product.unit} are left in stock, so the quantity cannot be reduced that much.`, 409);
    }
    batch.quantity = round(batch.quantity + change);
    batch.remaining = Math.max(0, round(batch.remaining + change));
  }

  const costChanged = cost !== undefined && Math.abs(cost - batch.unitCost) > ROUNDING;
  if (costChanged) {
    if (opening.costLocked) throw new AppError('The cost cannot be changed: this stock already includes purchases.', 409);
    batch.unitCost = cost;
    // The sales that used these units are corrected too.
    const lines = await tx.saleTransactionItem.findMany({ where: { productId: product.id, sale: { businessId: product.businessId } } });
    for (const line of lines) {
      if (line.details?.lineType === 'labour') continue;
      if (!Array.isArray(line.costBatches)) {
        if (!line.details?.stockTaken) {
          await tx.saleTransactionItem.update({ where: { id: line.id }, data: { costTotal: cost > 0 ? round(line.quantity * cost, 2) : null } });
        }
        continue;
      }
      if (!line.costBatches.some((part) => part.batchId === batch.id)) continue;
      const costBatches = line.costBatches.map((part) => (part.batchId === batch.id ? { ...part, unitCost: cost } : part));
      await tx.saleTransactionItem.update({ where: { id: line.id }, data: { costBatches, costTotal: costOf(costBatches, line.quantity) } });
    }
  }
  await tx.stockBatch.update({
    where: { id: batch.id },
    data: { quantity: batch.quantity, remaining: batch.remaining, unitCost: batch.unitCost }
  });
  return costChanged;
};

/** Takes a deleted purchase out of stock. Its own units leave first; units of it already sold come off the other batches. */
export const removePurchase = async (tx, batches, purchaseId, quantity) => {
  await takeFromBatches(tx, batches, quantity, (batch) => batch.purchaseId === purchaseId);
  if (await tx.stockBatch.count({ where: { purchaseId } })) return;
  // Recorded before batches existed: its units were counted in the opening batch.
  const opening = batches.find((batch) => batch.source === 'opening');
  opening.quantity = round(Math.max(opening.remaining, opening.quantity - quantity));
  await tx.stockBatch.update({ where: { id: opening.id }, data: { quantity: opening.quantity } });
};

/** Adds a bring-in cost (transport, customs...) to the units left from that purchase, or to all units when none is left. */
export const addCostToBatches = async (tx, batches, amount, purchaseId) => {
  const left = batches.filter((batch) => batch.remaining > ROUNDING);
  const ofPurchase = left.filter((batch) => purchaseId && batch.purchaseId === purchaseId);
  const targets = ofPurchase.length ? ofPurchase : left;
  const units = sumRemaining(targets);
  for (const batch of targets) {
    batch.unitCost = round(batch.unitCost + amount / units, 4);
    await tx.stockBatch.update({ where: { id: batch.id }, data: { unitCost: batch.unitCost } });
  }
};

/** Cost of the units taken, or null when the cost of some of them is unknown. */
export const costOf = (used, quantity) => {
  const units = used.reduce((sum, part) => sum + part.quantity, 0);
  if (!used.length || Math.abs(units - quantity) > ROUNDING * 10 || used.some((part) => !(part.unitCost > 0))) return null;
  return round(used.reduce((sum, part) => sum + part.quantity * part.unitCost, 0), 2);
};

/** Puts sold units back into the batches they came from, at the cost they had. */
export const returnToBatches = async (tx, product, batches, quantity, item) => {
  let left = quantity;
  for (const part of Array.isArray(item.costBatches) ? item.costBatches : []) {
    const back = Math.min(left, Number(part.quantity) || 0);
    if (back <= ROUNDING) continue;
    left -= back;
    const batch = batches.find((b) => b.id === part.batchId) || (await tx.stockBatch.findUnique({ where: { id: part.batchId } }));
    if (batch) {
      const remaining = round(batch.remaining + back);
      await tx.stockBatch.update({ where: { id: batch.id }, data: { remaining } });
      batch.remaining = remaining;
      if (!batches.includes(batch)) batches.push(batch);
    } else {
      // The purchase it came from was deleted since.
      await addBatch(tx, batches, { productId: product.id, quantity: back, unitCost: part.unitCost, source: 'return', receivedAt: item.createdAt });
    }
  }
  if (left > ROUNDING) {
    // Sold before batches existed: those units belong to the opening batch.
    const opening = batches.find((batch) => batch.source === 'opening');
    opening.remaining = round(opening.remaining + left);
    opening.quantity = Math.max(opening.quantity, opening.remaining);
    await tx.stockBatch.update({ where: { id: opening.id }, data: { remaining: opening.remaining, quantity: opening.quantity } });
  }
  batches.sort(oldestFirst);
};
