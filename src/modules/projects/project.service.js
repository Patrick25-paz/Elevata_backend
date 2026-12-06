import prisma from '../../config/prisma.js';
import { AppError } from '../../utils/errors.js';

/**
 * Client projects (contracts) and their milestones.
 *
 * Money model (cash basis):
 *  - every payment from the client (advance, installment, final) is a BusinessLedgerEntry
 *    CASH_IN with category "Project payment" linked by projectId (and optionally milestoneId),
 *    so it flows into revenue and cash flow like any other income;
 *  - project costs are purchases (InventoryTransaction) and CASH_OUT / EXPENSE ledger rows
 *    linked by projectId / milestoneId.
 * Payment status is never typed by the user: it is worked out from value vs. received.
 */

export const PROJECT_PAYMENT_CATEGORY = 'Project payment';
export const PROJECT_STATUSES = ['Active', 'On Hold', 'Completed', 'Cancelled'];
export const MILESTONE_STATUSES = ['Planned', 'In Progress', 'Completed'];
const OPEN_STATUSES = ['Active', 'On Hold'];
const PAYMENT_KINDS = ['Advance', 'Installment', 'Final payment'];

const EPSILON = 0.5; // RWF rounding tolerance

/** "Fully paid" | "Partially paid" | "Not paid" | "Not applicable" */
export const paymentStatusFor = (value, received) => {
  const v = Number(value) || 0;
  const r = Number(received) || 0;
  if (v <= 0) return r > 0 ? 'Fully paid' : 'Not applicable';
  if (r <= 0) return 'Not paid';
  if (r >= v - EPSILON) return 'Fully paid';
  return 'Partially paid';
};

const isCancelled = (status) => String(status || '').toLowerCase() === 'cancelled';

const toDate = (value, field, { required = false } = {}) => {
  if (value === undefined || value === null || value === '') {
    if (required) throw new AppError(`${field} is required.`, 400);
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new AppError(`${field} is not a valid date.`, 400);
  return date;
};

const toAmount = (value, field, { required = false, allowZero = true } = {}) => {
  if (value === undefined || value === null || value === '') {
    if (required) throw new AppError(`${field} is required.`, 400);
    return null;
  }
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || (!allowZero && amount === 0)) {
    throw new AppError(`${field} must be a ${allowZero ? 'positive number or 0' : 'number above 0'}.`, 400);
  }
  return amount;
};

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

const getBusinessId = async (userId) => {
  const business = await prisma.business.findUnique({ where: { userId }, select: { id: true } });
  if (!business) throw new AppError('Complete your business profile first.', 404);
  return business.id;
};

const projectInclude = {
  milestones: { orderBy: [{ dueDate: 'asc' }, { recordedAt: 'asc' }] },
  ledgerEntries: {
    select: { id: true, kind: true, amount: true, category: true, description: true, paymentMethod: true, status: true, occurredAt: true, milestoneId: true, metadata: true },
    orderBy: { occurredAt: 'asc' }
  },
  purchases: {
    select: { id: true, supplier: true, invoiceNumber: true, totalAmount: true, status: true, createdAt: true, milestoneId: true },
    orderBy: { createdAt: 'asc' }
  }
};

/** Add received / costs / balance / payment status to a project and each milestone. */
export const summarizeProject = (project) => {
  const payments = project.ledgerEntries.filter((e) => e.kind === 'CASH_IN' && !isCancelled(e.status));
  const costEntries = project.ledgerEntries.filter((e) => (e.kind === 'CASH_OUT' || e.kind === 'EXPENSE') && !isCancelled(e.status));
  const purchases = project.purchases.filter((p) => !isCancelled(p.status));

  const received = payments.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const materialCosts = purchases.reduce((sum, p) => sum + (Number(p.totalAmount) || 0), 0);
  const otherCosts = costEntries.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const contractValue = Number(project.contractValue) || 0;

  const milestones = project.milestones.map((m) => {
    const mReceived = payments.filter((e) => e.milestoneId === m.id).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const mCosts =
      purchases.filter((p) => p.milestoneId === m.id).reduce((sum, p) => sum + (Number(p.totalAmount) || 0), 0) +
      costEntries.filter((e) => e.milestoneId === m.id).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    return {
      ...m,
      received: mReceived,
      costs: mCosts,
      balance: Math.max(0, (Number(m.amount) || 0) - mReceived),
      paymentStatus: paymentStatusFor(m.amount, mReceived)
    };
  });

  const { ledgerEntries, purchases: rawPurchases, ...rest } = project;
  return {
    ...rest,
    milestones,
    payments: payments.map((e) => ({
      id: e.id,
      amount: e.amount,
      paymentMethod: e.paymentMethod,
      occurredAt: e.occurredAt,
      milestoneId: e.milestoneId,
      kind: e.metadata?.paymentKind || 'Installment',
      reference: e.metadata?.reference || null,
      notes: e.metadata?.notes || null
    })),
    costs: [
      ...rawPurchases.filter((p) => !isCancelled(p.status)).map((p) => ({
        id: p.id, source: 'purchase', label: `Purchase — ${p.supplier || 'Supplier'}`, amount: p.totalAmount, date: p.createdAt, milestoneId: p.milestoneId
      })),
      ...costEntries.map((e) => ({
        id: e.id, source: 'expense', label: e.category ? `${e.category} — ${e.description}` : e.description, amount: e.amount, date: e.occurredAt, milestoneId: e.milestoneId
      }))
    ].sort((a, b) => new Date(a.date) - new Date(b.date)),
    received,
    balance: Math.max(0, contractValue - received),
    paidPercent: contractValue > 0 ? Math.min(100, Math.round((received / contractValue) * 100)) : null,
    paymentStatus: paymentStatusFor(contractValue, received),
    materialCosts,
    otherCosts,
    totalCosts: materialCosts + otherCosts,
    profit: received - materialCosts - otherCosts,
    milestonesDone: milestones.filter((m) => m.status === 'Completed').length,
    milestonesTotal: milestones.length,
    isOpen: OPEN_STATUSES.includes(project.status)
  };
};

/**
 * Validate an optional project / milestone link for a new purchase or ledger entry.
 * Only open (not completed / cancelled) projects can receive new links.
 * Returns { projectId, milestoneId, project } with nulls when nothing is linked.
 */
export const resolveProjectLink = async (businessId, projectId, milestoneId) => {
  if (!projectId) {
    if (milestoneId) throw new AppError('Choose the project the milestone belongs to.', 400);
    return { projectId: null, milestoneId: null, project: null };
  }
  const project = await prisma.project.findFirst({ where: { id: projectId, businessId } });
  if (!project) throw new AppError('Linked project not found.', 404);
  if (!OPEN_STATUSES.includes(project.status)) {
    throw new AppError(`Project "${project.name}" is ${project.status.toLowerCase()}; reopen it to link new records.`, 400);
  }
  if (milestoneId) {
    const milestone = await prisma.projectMilestone.findFirst({ where: { id: milestoneId, projectId } });
    if (!milestone) throw new AppError('Linked milestone not found on this project.', 404);
  }
  return { projectId, milestoneId: milestoneId || null, project };
};

const findOwnedProject = async (businessId, id) => {
  const project = await prisma.project.findFirst({ where: { id, businessId }, include: projectInclude });
  if (!project) throw new AppError('Project not found.', 404);
  return project;
};

const projectFields = (payload, { partial }) => {
  const data = {};
  const set = (key, value) => { if (value !== undefined) data[key] = value; };

  if (!partial || payload.name !== undefined) {
    const name = text(payload.name);
    if (!name) throw new AppError('Project name is required.', 400);
    data.name = name;
  }
  if (!partial || payload.clientName !== undefined) {
    const clientName = text(payload.clientName);
    if (!clientName) throw new AppError('Client name is required.', 400);
    data.clientName = clientName;
  }
  ['clientPhone', 'clientEmail', 'clientTin', 'clientAddress', 'notes'].forEach((key) => {
    if (payload[key] !== undefined) set(key, text(payload[key]));
  });
  if (!partial || payload.contractValue !== undefined) {
    data.contractValue = toAmount(payload.contractValue, 'Total project amount', { required: true });
  }
  if (!partial || payload.startDate !== undefined) {
    data.startDate = toDate(payload.startDate, 'Start date', { required: true });
  }
  if (payload.expectedEndDate !== undefined) data.expectedEndDate = toDate(payload.expectedEndDate, 'Expected end date');
  if (payload.status !== undefined) {
    if (!PROJECT_STATUSES.includes(payload.status)) throw new AppError('Invalid project status.', 400);
    data.status = payload.status;
    data.completedAt = payload.status === 'Completed' ? (toDate(payload.completedAt, 'Completion date') || new Date()) : null;
  }
  if (data.startDate && data.expectedEndDate && data.expectedEndDate < data.startDate) {
    throw new AppError('Expected end date cannot be before the start date.', 400);
  }
  return data;
};

const milestoneFields = (payload, { partial }) => {
  const data = {};
  if (!partial || payload.title !== undefined) {
    const title = text(payload.title);
    if (!title) throw new AppError('Milestone title is required.', 400);
    data.title = title;
  }
  if (payload.description !== undefined) data.description = text(payload.description);
  if (payload.amount !== undefined) data.amount = toAmount(payload.amount, 'Milestone amount');
  if (payload.dueDate !== undefined) data.dueDate = toDate(payload.dueDate, 'Due date');
  if (payload.status !== undefined) {
    if (!MILESTONE_STATUSES.includes(payload.status)) throw new AppError('Invalid milestone status.', 400);
    data.status = payload.status;
    data.completedAt = payload.status === 'Completed' ? (toDate(payload.completedAt, 'Completion date') || new Date()) : null;
  }
  return data;
};

const paymentData = ({ businessId, project, payload }) => {
  const amount = toAmount(payload.amount, 'Payment amount', { required: true, allowZero: false });
  const kind = PAYMENT_KINDS.includes(payload.kind) ? payload.kind : 'Installment';
  return {
    businessId,
    kind: 'CASH_IN',
    amount,
    category: PROJECT_PAYMENT_CATEGORY,
    description: `${kind} — ${project.name}`,
    counterparty: project.clientName,
    paymentMethod: text(payload.paymentMethod) || 'Bank Transfer',
    status: 'Completed',
    projectId: project.id,
    milestoneId: payload.milestoneId || null,
    metadata: { paymentKind: kind, reference: text(payload.reference), notes: text(payload.notes), projectName: project.name },
    occurredAt: toDate(payload.date, 'Payment date') || new Date()
  };
};

class ProjectService {
  async list(userId) {
    const businessId = await getBusinessId(userId);
    const projects = await prisma.project.findMany({
      where: { businessId },
      include: projectInclude,
      orderBy: [{ createdAt: 'desc' }]
    });
    return projects.map(summarizeProject);
  }

  async get(userId, id) {
    const businessId = await getBusinessId(userId);
    return summarizeProject(await findOwnedProject(businessId, id));
  }

  /** Create a project, optionally with its first milestones and the advance already paid. */
  async create(userId, payload = {}) {
    const businessId = await getBusinessId(userId);
    const data = projectFields(payload, { partial: false });
    const milestones = Array.isArray(payload.milestones)
      ? payload.milestones.filter((m) => text(m?.title)).map((m) => milestoneFields(m, { partial: false }))
      : [];
    const advance = payload.advance && Number(payload.advance.amount) > 0 ? payload.advance : null;
    if (advance && data.contractValue > 0 && Number(advance.amount) > data.contractValue + EPSILON) {
      throw new AppError('The advance cannot be more than the total project amount.', 400);
    }

    const id = await prisma.$transaction(async (tx) => {
      const project = await tx.project.create({
        data: { ...data, businessId, milestones: milestones.length ? { create: milestones } : undefined }
      });
      if (advance) {
        await tx.businessLedgerEntry.create({
          data: paymentData({ businessId, project, payload: { ...advance, kind: 'Advance', milestoneId: null } })
        });
      }
      return project.id;
    });
    return this.get(userId, id);
  }

  async update(userId, id, payload = {}) {
    const businessId = await getBusinessId(userId);
    const existing = await findOwnedProject(businessId, id);
    const data = projectFields(payload, { partial: true });
    const start = data.startDate || existing.startDate;
    const end = data.expectedEndDate !== undefined ? data.expectedEndDate : existing.expectedEndDate;
    if (start && end && end < start) throw new AppError('Expected end date cannot be before the start date.', 400);
    if (data.contractValue !== undefined && data.contractValue > 0) {
      const received = summarizeProject(existing).received;
      if (received > data.contractValue + EPSILON) {
        throw new AppError(`The client has already paid ${Math.round(received).toLocaleString()} RWF; the total project amount cannot be lower.`, 400);
      }
    }
    await prisma.project.update({ where: { id }, data });
    return this.get(userId, id);
  }

  /** Deleting a project keeps its payments and costs in the books; they just lose the project link. */
  async remove(userId, id) {
    const businessId = await getBusinessId(userId);
    await findOwnedProject(businessId, id);
    await prisma.project.delete({ where: { id } });
    return { id };
  }

  async addMilestone(userId, projectId, payload = {}) {
    const businessId = await getBusinessId(userId);
    const project = await findOwnedProject(businessId, projectId);
    if (!OPEN_STATUSES.includes(project.status)) throw new AppError('Reopen the project to add milestones.', 400);
    await prisma.projectMilestone.create({ data: { ...milestoneFields(payload, { partial: false }), projectId } });
    return this.get(userId, projectId);
  }

  async updateMilestone(userId, projectId, milestoneId, payload = {}) {
    const businessId = await getBusinessId(userId);
    const project = await findOwnedProject(businessId, projectId);
    if (!project.milestones.some((m) => m.id === milestoneId)) throw new AppError('Milestone not found.', 404);
    await prisma.projectMilestone.update({ where: { id: milestoneId }, data: milestoneFields(payload, { partial: true }) });
    return this.get(userId, projectId);
  }

  async removeMilestone(userId, projectId, milestoneId) {
    const businessId = await getBusinessId(userId);
    const project = await findOwnedProject(businessId, projectId);
    if (!project.milestones.some((m) => m.id === milestoneId)) throw new AppError('Milestone not found.', 404);
    await prisma.projectMilestone.delete({ where: { id: milestoneId } });
    return this.get(userId, projectId);
  }

  /** Record money received from the client: advance, installment or final payment. */
  async recordPayment(userId, projectId, payload = {}) {
    const businessId = await getBusinessId(userId);
    const project = await findOwnedProject(businessId, projectId);
    if (isCancelled(project.status)) throw new AppError('This project is cancelled.', 400);
    if (payload.milestoneId && !project.milestones.some((m) => m.id === payload.milestoneId)) {
      throw new AppError('Milestone not found on this project.', 404);
    }
    const data = paymentData({ businessId, project, payload });
    const summary = summarizeProject(project);
    if (Number(project.contractValue) > 0 && data.amount > summary.balance + EPSILON) {
      throw new AppError(
        `Only ${Math.round(summary.balance).toLocaleString()} RWF is left to pay on this project. Increase the total project amount first if the client is paying for extra work.`,
        400
      );
    }
    await prisma.businessLedgerEntry.create({ data });
    return this.get(userId, projectId);
  }
}

export default new ProjectService();
