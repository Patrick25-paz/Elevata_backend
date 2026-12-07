import { randomBytes } from 'node:crypto';
import prisma from '../../config/prisma.js';
import { AppError } from '../../utils/errors.js';
import { sendEmail } from '../../utils/resend.js';
import { renderEmail, paragraph, highlight, detailsTable } from '../../utils/emailTemplate.js';
import { uploadMulterFile, deleteObject, getObject } from '../../utils/r2Storage.js';

// Complaint evidence is private: stored under private/ and only streamed to admins.
const COMPLAINT_EVIDENCE_FOLDER = 'private/complaints';

const INTERNAL_RECIPIENT = 'info@voltaleltd.com';

const referenceNumber = () => {
  const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return `ELV-${date}-${randomBytes(4).toString('hex').toUpperCase()}`;
};

const complaintRows = (complaint) => [
  ['Complaint Reference', complaint.referenceNumber],
  ['Submitted', complaint.submittedAt.toISOString()],
  ['Full Name', complaint.fullName],
  ['Email', complaint.email],
  ['Phone', complaint.phone],
  ['Organization', complaint.organizationName],
  ['Role', complaint.role],
  ['Category', complaint.category],
  ['Related Institution / Provider', complaint.relatedInstitution],
  ['Transaction / Application ID', complaint.transactionReference],
  ['Subject', complaint.subject],
  ['Preferred Resolution', complaint.preferredResolution],
  ['Description', complaint.description]
];

const internalComplaintEmail = (complaint, { retry = false } = {}) => renderEmail({
  eyebrow: retry ? 'Delivery retry' : 'Support desk',
  title: retry ? 'Complaint delivery retry' : 'New complaint received',
  preheader: `${complaint.category} complaint ${complaint.referenceNumber}`,
  content: [
    paragraph(`A complaint has been submitted through Elevata and is waiting for review.`),
    detailsTable(complaintRows(complaint)),
    paragraph('Supporting evidence is stored securely in the Elevata complaint record and is not attached to this email.', { muted: true, size: 13 })
  ].join('')
});

const acknowledgementEmail = (complaint) => renderEmail({
  eyebrow: 'Elevata Support',
  title: 'Your complaint has been received',
  preheader: `Reference ${complaint.referenceNumber} - we are reviewing your concern.`,
  content: [
    paragraph('Thank you for contacting Elevata Support. Your complaint has been recorded and our team will review it.'),
    highlight('Complaint reference', complaint.referenceNumber),
    paragraph('We will contact you about the next steps. Please keep this reference number for any future communication.'),
    paragraph('For urgent assistance, call <strong style="color:#0f172a;">+250 791 689 396</strong>.', { muted: true, size: 13 })
  ].join('')
});

class ComplaintService {
  async createComplaint({ user, data, file }) {
    if (data.website) throw new AppError('Unable to process this submission.', 400);

    const stored = file ? await uploadMulterFile(file, COMPLAINT_EVIDENCE_FOLDER) : null;

    let complaint;
    try {
      complaint = await prisma.complaint.create({
      data: {
        referenceNumber: referenceNumber(),
        submittedById: user.id,
        fullName: data.fullName,
        email: data.email,
        phone: data.phone || null,
        organizationName: data.organizationName || null,
        role: data.role,
        category: data.category,
        relatedInstitution: data.relatedInstitution || null,
        transactionReference: data.transactionReference || null,
        subject: data.subject,
        description: data.description,
        preferredResolution: data.preferredResolution || null,
        evidence: stored ? { create: { fileName: file.originalname, mimeType: file.mimetype, sizeBytes: file.size, storageKey: stored.key } } : undefined,
        auditEvents: { create: { actorId: user.id, action: 'Complaint submitted', toStatus: 'Received' } }
      }
      });
    } catch (error) {
      if (stored) await deleteObject(stored.key);
      throw error;
    }

    const subject = `[Elevata Complaint] ${complaint.category} – ${complaint.referenceNumber}`;
    const internalHtml = internalComplaintEmail(complaint);
    const acknowledgementHtml = acknowledgementEmail(complaint);

    let internalStatus = 'Sent';
    let acknowledgementStatus = 'Sent';
    let deliveryError = null;
    try { await sendEmail({ to: INTERNAL_RECIPIENT, subject, html: internalHtml }); } catch (error) { internalStatus = 'Failed'; deliveryError = error.message; }
    try { await sendEmail({ to: complaint.email, subject: `We received your Elevata complaint ${complaint.referenceNumber}`, html: acknowledgementHtml }); } catch (error) { acknowledgementStatus = 'Failed'; deliveryError = deliveryError || error.message; }

    const updated = await prisma.complaint.update({
      where: { id: complaint.id },
      data: { emailDeliveryStatus: internalStatus, acknowledgementStatus, emailDeliveryError: deliveryError }
    });
    if (internalStatus === 'Failed' || acknowledgementStatus === 'Failed') {
      throw new AppError(`Complaint recorded as ${complaint.referenceNumber}, but email delivery could not be completed. Please contact support with this reference.`, 502);
    }
    return { referenceNumber: updated.referenceNumber, submittedAt: updated.submittedAt };
  }

  async listComplaints(filters = {}) {
    const where = {};
    if (filters.status) where.status = filters.status;
    if (filters.category) where.category = filters.category;
    if (filters.severity) where.severity = filters.severity;
    if (filters.from || filters.to) where.submittedAt = {
      ...(filters.from ? { gte: new Date(`${filters.from}T00:00:00.000Z`) } : {}),
      ...(filters.to ? { lte: new Date(`${filters.to}T23:59:59.999Z`) } : {})
    };
    if (filters.search) where.OR = [{ referenceNumber: { contains: filters.search, mode: 'insensitive' } }, { subject: { contains: filters.search, mode: 'insensitive' } }, { email: { contains: filters.search, mode: 'insensitive' } }];
    return prisma.complaint.findMany({ where, include: { evidence: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true } }, auditEvents: { orderBy: { createdAt: 'asc' } } }, orderBy: { submittedAt: 'desc' } });
  }

  async updateComplaint(id, data, actorId) {
    const existing = await prisma.complaint.findUnique({ where: { id } });
    if (!existing) throw new AppError('Complaint not found.', 404);
    const nextStatus = data.status || existing.status;
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.complaint.update({ where: { id }, data: { ...data, assignedTo: data.assignedTo || null, resolvedAt: ['Resolved', 'Closed'].includes(nextStatus) ? new Date() : existing.resolvedAt } });
      await tx.complaintAudit.create({ data: { complaintId: id, actorId, action: 'Complaint updated', fromStatus: existing.status, toStatus: nextStatus, notes: data.internalNotes || data.resolutionDetails || null } });
      return result;
    });
    return updated;
  }

  async retryDelivery(id, actorId) {
    const complaint = await prisma.complaint.findUnique({ where: { id } });
    if (!complaint) throw new AppError('Complaint not found.', 404);

    const subject = `[Elevata Complaint] ${complaint.category} – ${complaint.referenceNumber}`;
    const internalHtml = internalComplaintEmail(complaint, { retry: true });
    const acknowledgementHtml = acknowledgementEmail(complaint);
    let internalStatus = complaint.emailDeliveryStatus;
    let acknowledgementStatus = complaint.acknowledgementStatus;
    let deliveryError = null;
    try { await sendEmail({ to: INTERNAL_RECIPIENT, subject, html: internalHtml }); internalStatus = 'Sent'; } catch (error) { internalStatus = 'Failed'; deliveryError = error.message; }
    try { await sendEmail({ to: complaint.email, subject: `We received your Elevata complaint ${complaint.referenceNumber}`, html: acknowledgementHtml }); acknowledgementStatus = 'Sent'; } catch (error) { acknowledgementStatus = 'Failed'; deliveryError = deliveryError || error.message; }
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.complaint.update({ where: { id }, data: { emailDeliveryStatus: internalStatus, acknowledgementStatus, emailDeliveryError: deliveryError } });
      await tx.complaintAudit.create({ data: { complaintId: id, actorId, action: 'Email delivery retried', notes: deliveryError || 'Email delivery accepted by provider' } });
      return result;
    });
    if (internalStatus === 'Failed' || acknowledgementStatus === 'Failed') throw new AppError('Complaint email delivery is still failing. The record has been preserved.', 502);
    return updated;
  }

  async getEvidence(complaintId, evidenceId) {
    const evidence = await prisma.complaintEvidence.findFirst({ where: { id: evidenceId, complaintId } });
    if (!evidence) throw new AppError('Evidence not found.', 404);
    if (evidence.content || !evidence.storageKey) return evidence; // legacy DB bytes
    let object;
    try {
      object = await getObject(evidence.storageKey);
    } catch {
      throw new AppError('The stored evidence file is unavailable.', 404);
    }
    return { ...evidence, stream: object.Body, contentLength: object.ContentLength };
  }
}

export default new ComplaintService();