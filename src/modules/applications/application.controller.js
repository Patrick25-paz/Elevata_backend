import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import prisma from '../../config/prisma.js';
import { AppError } from '../../utils/errors.js';
import { successResponse } from '../../utils/response.js';
import { uploadMulterFile, deleteObject, getObject } from '../../utils/r2Storage.js';

// Application documents are sensitive: they go under a private prefix and are only
// streamed back through the authenticated download route, never by public URL.
const APPLICATION_DOCS_FOLDER = 'private/applications';
const isR2Key = (storageKey = '') => storageKey.startsWith(`${APPLICATION_DOCS_FOLDER}/`);

// ---------------------------------------------------------------------------
// Repayments
// ---------------------------------------------------------------------------
const PAYMENT_METHODS = ['MTN Mobile Money', 'Airtel Money', 'Bank Transfer', 'Bank Deposit', 'Cheque', 'Standing Order', 'Cash'];
const MOBILE_METHODS = ['MTN Mobile Money', 'Airtel Money'];
const BANK_METHODS = ['Bank Transfer', 'Bank Deposit', 'Cheque', 'Standing Order'];
// Older records used longer method names.
const METHOD_ALIASES = {
  'Bank Transfer (RTGS / Internal)': 'Bank Transfer',
  'Branch Cash Deposit': 'Bank Deposit',
  'Cheque Deposit': 'Cheque'
};

/** Payments submitted by a borrower that the lender has not confirmed or rejected yet. */
const isPendingPayment = (payment) => payment?.status === 'Pending Approval';

const cleanText = (value, max) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

/** Validates repayment details; borrowers must give everything the lender needs to trace the money. */
const validatePaymentInput = (body = {}, { requireDetails }) => {
  const amount = Math.round(Number(body.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new AppError('Enter a valid payment amount.', 400);

  const rawMethod = cleanText(body.paymentMethod ?? body.method, 60) || '';
  const method = METHOD_ALIASES[rawMethod] || rawMethod;
  if (!PAYMENT_METHODS.includes(method)) throw new AppError(`Choose a payment method: ${PAYMENT_METHODS.join(', ')}.`, 400);

  const payerName = cleanText(body.payerName, 120);
  const reference = cleanText(body.reference, 80);
  const bankName = cleanText(body.bankName, 120);
  const phoneDigits = String(body.phoneNumber ?? '').replace(/[^\d+]/g, '');
  const phoneNumber = phoneDigits ? phoneDigits.slice(0, 16) : null;
  const notes = cleanText(body.notes, 500);

  if (requireDetails) {
    if (!payerName || payerName.length < 2) throw new AppError('Enter the name of the person or business that paid.', 400);
    if (!reference || reference.length < 4) throw new AppError('Enter the transaction reference from your payment confirmation.', 400);
    if (MOBILE_METHODS.includes(method) && !/^\+?\d{9,15}$/.test(phoneNumber || '')) {
      throw new AppError('Enter the mobile money number the payment was sent from.', 400);
    }
    if (BANK_METHODS.includes(method) && !bankName) throw new AppError('Enter the bank the payment was made from.', 400);
  }

  return { amount, method, payerName, reference, bankName, phoneNumber, notes };
};

/** Applies a confirmed payment to the loan totals; returns the new application status. */
const applyConfirmedPayment = (notesMeta, financial, amount, currentStatus) => {
  const totalPaid = financial.totalPaid + amount;
  const remainingBalance = Math.max(0, financial.totalPayable - totalPaid);
  Object.assign(notesMeta, {
    approvedAmount: financial.approvedAmount,
    interestRate: financial.interestRate,
    termMonths: financial.termMonths,
    monthlyInstallment: financial.monthlyInstallment,
    totalPayable: financial.totalPayable,
    totalPaid,
    remainingBalance
  });
  if (remainingBalance <= 0) return 'Completed';
  const nextDue = notesMeta.nextDueDate ? new Date(notesMeta.nextDueDate) : new Date();
  nextDue.setDate(nextDue.getDate() + 30);
  notesMeta.nextDueDate = nextDue.toISOString().slice(0, 10);
  return currentStatus;
};

/**
 * Saves the application's notes only if nobody changed it since it was read,
 * so two officers confirming at once cannot count a payment twice.
 */
const saveApplicationNotes = async (existing, notesMeta, status) => {
  const result = await prisma.financingApplication.updateMany({
    where: { id: existing.id, updatedAt: existing.updatedAt },
    data: { status, notes: JSON.stringify(notesMeta) }
  });
  if (result.count === 0) throw new AppError('This loan was just updated by someone else. Refresh and try again.', 409);
  return prisma.financingApplication.findUnique({ where: { id: existing.id }, include: applicationInclude });
};

const recordRepaymentInLedger = (application, payment, remainingBalance) =>
  prisma.businessLedgerEntry.create({
    data: {
      businessId: application.businessId,
      kind: 'loan_repayment',
      amount: Number(payment.amount),
      category: 'Loan Repayment',
      description: `Loan Repayment (${payment.method}) - ${application.opportunity.title} [Ref: ${payment.reference}]`,
      counterparty: application.opportunity.institution,
      paymentMethod: payment.method,
      status: 'Completed',
      metadata: { applicationId: application.id, paymentId: payment.id, reference: payment.reference, remainingBalance },
      occurredAt: new Date()
    }
  }).catch((err) => console.warn('Ledger repayment entry warning:', err.message));

/**
 * Admins review every application; an institution only reviews applications
 * made to opportunities it published itself.
 */
const canReview = (user, opportunity) =>
  user.role === 'ADMIN' || (user.role === 'FINANCIAL_INSTITUTION' && Boolean(opportunity?.authorId) && opportunity.authorId === user.id);

const assertCanReview = (user, opportunity) => {
  if (!canReview(user, opportunity)) throw new AppError('Application not found.', 404);
};

/** Upload every multer file to R2 and attach its object key as `storageKey`. */
const storeFilesInR2 = async (files = []) => {
  const stored = [];
  try {
    for (const file of files) {
      const { key } = await uploadMulterFile(file, APPLICATION_DOCS_FOLDER);
      stored.push({ ...file, storageKey: key });
    }
  } catch (error) {
    await Promise.all(stored.map((file) => deleteObject(file.storageKey)));
    throw error;
  }
  return stored;
};

const applicationInclude = {
  documents: {
    orderBy: { uploadedAt: 'asc' },
    select: {
      id: true,
      documentType: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      uploadedAt: true
    }
  },
  opportunity: true,
  business: { include: { user: { select: { email: true, phone: true } } } }
};

const removeUploadedFiles = async (files = []) => {
  await Promise.all(files.filter((file) => file.storageKey).map((file) => deleteObject(file.storageKey)));
};

const normalizeApplicationStatus = (status) => {
  const value = (status || '').toString().trim();
  if (!value) return 'Under Review';
  const lower = value.toLowerCase();
  if (['submitted', 'pending', 'under review', 'under_review', 'in progress', 'review'].includes(lower)) return 'Under Review';
  if (['approved'].includes(lower)) return 'Approved';
  if (lower === 'disbursed') return 'Disbursed';
  if (['completed', 'repaid'].includes(lower)) return 'Completed';
  if (['rejected', 'declined', 'denied'].includes(lower)) return 'Rejected';
  return value;
};

const parseApplicationNotes = (rawNotes) => {
  if (!rawNotes) return { applicantNotes: '', payments: [] };
  if (typeof rawNotes === 'object' && rawNotes !== null) return rawNotes;
  try {
    const parsed = JSON.parse(rawNotes);
    if (typeof parsed === 'object' && parsed !== null) {
      return {
        applicantNotes: parsed.applicantNotes || '',
        approvedAmount: parsed.approvedAmount !== undefined ? Number(parsed.approvedAmount) : null,
        interestRate: parsed.interestRate !== undefined ? Number(parsed.interestRate) : null,
        termMonths: parsed.termMonths !== undefined ? Number(parsed.termMonths) : null,
        monthlyInstallment: parsed.monthlyInstallment !== undefined ? Number(parsed.monthlyInstallment) : null,
        totalPayable: parsed.totalPayable !== undefined ? Number(parsed.totalPayable) : null,
        totalPaid: parsed.totalPaid !== undefined ? Number(parsed.totalPaid) : 0,
        remainingBalance: parsed.remainingBalance !== undefined ? Number(parsed.remainingBalance) : null,
        nextDueDate: parsed.nextDueDate || null,
        disbursed: Boolean(parsed.disbursed),
        disbursedAt: parsed.disbursedAt || null,
        disbursedAmount: parsed.disbursedAmount !== undefined ? Number(parsed.disbursedAmount) : null,
        disbursementRef: parsed.disbursementRef || null,
        payments: Array.isArray(parsed.payments) ? parsed.payments : []
      };
    }
  } catch {
    // rawNotes is plain text
  }
  return {
    applicantNotes: String(rawNotes || ''),
    payments: []
  };
};

// Interest rate the publisher advertised on the opportunity (stored in metadata).
const getPublishedRate = (opportunity) => {
  const meta = opportunity?.metadata && typeof opportunity.metadata === 'object' ? opportunity.metadata : {};
  const rate = Number(meta.loanRate);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
};

const calculateFinancialMetrics = (data, requestedAmount, requestedTerm, publishedRate = null) => {
  const principal = Number(data.approvedAmount ?? requestedAmount ?? 5000000);
  const rate = Number(data.interestRate ?? publishedRate ?? 12);
  const term = Number(data.termMonths ?? requestedTerm ?? 12);

  // Flat (simple) interest charged on the full principal for the whole term.
  // Always derived from principal/rate/term so a change of terms by the
  // banker is reflected immediately (stored totals are never trusted).
  const interestTotal = Math.round(principal * (rate / 100) * (term / 12));
  const totalPayable = Math.round(principal + interestTotal);
  const monthlyInstallment = Math.round(totalPayable / (term || 1));

  const totalPaid = Number(data.totalPaid ?? 0);
  const remainingBalance = Math.max(0, totalPayable - totalPaid);

  return {
    approvedAmount: principal,
    interestRate: rate,
    termMonths: term,
    interestTotal,
    monthlyInstallment,
    totalPayable,
    totalPaid,
    remainingBalance
  };
};

const serializeApplication = (application) => {
  const parsed = parseApplicationNotes(application.notes);
  const normalizedStatus = normalizeApplicationStatus(application.status);

  let financialInfo = {};
  if (['Approved', 'Disbursed', 'Completed'].includes(normalizedStatus)) {
    financialInfo = calculateFinancialMetrics(
      parsed,
      application.requestedAmount,
      application.termMonths,
      getPublishedRate(application.opportunity)
    );
  } else {
    financialInfo = {
      approvedAmount: parsed.approvedAmount ?? null,
      interestRate: parsed.interestRate ?? null,
      termMonths: parsed.termMonths ?? application.termMonths ?? null,
      monthlyInstallment: parsed.monthlyInstallment ?? null,
      totalPayable: parsed.totalPayable ?? null,
      totalPaid: parsed.totalPaid ?? 0,
      remainingBalance: parsed.remainingBalance ?? null
    };
  }

  let nextDueDate = parsed.nextDueDate;
  if (!nextDueDate && ['Approved', 'Disbursed'].includes(normalizedStatus)) {
    const due = new Date(application.updatedAt || application.submittedAt || Date.now());
    due.setDate(due.getDate() + 30);
    nextDueDate = due.toISOString().slice(0, 10);
  }

  return {
    id: application.id,
    opportunityId: application.opportunityId,
    opportunityTitle: application.opportunity?.title || 'Financing Program',
    institution: application.opportunity?.institution || 'Financial Institution',
    businessId: application.businessId,
    smeId: application.businessId,
    smeName: application.business?.businessName || 'Business Applicant',
    smeSector: application.business?.businessType || 'General Business',
    status: normalizedStatus,
    requestedAmount: application.requestedAmount,
    purpose: application.purpose,
    termMonths: financialInfo.termMonths || application.termMonths,
    contactPhone: application.contactPhone || application.business?.user?.phone || '',
    contactEmail: application.contactEmail || application.business?.user?.email || '',
    receivingAccountType: application.receivingAccountType,
    receivingBank: application.receivingBank,
    receivingAccountNumber: application.receivingAccountNumber,
    receivingMobileProvider: application.receivingMobileProvider,
    receivingMobileNumber: application.receivingMobileNumber,
    notes: parsed.applicantNotes || (typeof application.notes === 'string' ? application.notes : ''),
    applicantNotes: parsed.applicantNotes || '',
    feedback: application.feedback || 'Application received. Pending review by the financial institution.',
    appliedAt: application.submittedAt ? application.submittedAt.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
    submittedAt: application.submittedAt || new Date(),

    approvedAmount: financialInfo.approvedAmount,
    interestRate: financialInfo.interestRate,
    interestTotal: financialInfo.interestTotal ?? null,
    monthlyInstallment: financialInfo.monthlyInstallment,
    totalPayable: financialInfo.totalPayable,
    totalPaid: financialInfo.totalPaid,
    remainingBalance: financialInfo.remainingBalance,
    nextDueDate,
    disbursed: Boolean(parsed.disbursed),
    disbursedAt: parsed.disbursedAt ?? null,
    disbursedAmount: parsed.disbursedAmount ?? financialInfo.approvedAmount,
    disbursementRef: parsed.disbursementRef ?? null,
    payments: parsed.payments || [],

    documents: (application.documents || []).map((document) => ({
      id: document.id,
      documentType: document.documentType,
      name: document.documentType,
      fileName: document.fileName,
      mimeType: document.mimeType,
      sizeBytes: document.sizeBytes,
      uploadedAt: document.uploadedAt,
      downloadUrl: `/applications/${application.id}/documents/${document.id}`
    }))
  };
};

class ApplicationController {
  async createApplication(req, res) {
    let files = req.files || [];
    try {
      let business = await prisma.business.findUnique({ where: { userId: req.user.id } });
      if (!business) {
        const user = await prisma.user.findUnique({ where: { id: req.user.id } });
        if (user && user.role === 'BUSINESS') {
          business = await prisma.business.create({
            data: {
              userId: user.id,
              businessName: req.body.businessName || user.name || 'SME Enterprise',
              ownerName: user.name || 'Business Owner',
              businessType: 'Retail & Wholesale',
              province: 'Kigali City',
              district: 'Gasabo',
              sector: 'Kimironko',
              cell: 'Kibagabaga',
              village: 'Nyirabwana',
              latitude: -1.9441,
              longitude: 30.0619
            }
          });
        }
      }
      if (!business) throw new AppError('Complete your business profile before applying.', 400);

      const opportunity = await prisma.opportunity.findUnique({ where: { id: req.body.opportunityId } });
      if (!opportunity || opportunity.status !== 'Active') {
        throw new AppError('This opportunity is unavailable or closed.', 404);
      }

      let documentTypes;
      try {
        documentTypes = JSON.parse(req.body.documentTypes || '[]');
      } catch {
        throw new AppError('Document metadata is invalid.', 400);
      }

      if (!Array.isArray(documentTypes) || documentTypes.length !== files.length) {
        throw new AppError('Each uploaded file must include a matching document type.', 400);
      }

      const normalizedUploadedTypes = new Set(documentTypes.map((t) => (t || '').toString().trim().toLowerCase()));
      const missing = (opportunity.requiredDocs || []).filter(
        (required) => !normalizedUploadedTypes.has((required || '').toString().trim().toLowerCase())
      );
      if (missing.length) {
        throw new AppError(`Missing required documents: ${missing.join(', ')}`, 400);
      }

      files = await storeFilesInR2(files);

      // Check if an application already exists for this opportunity & business
      const existingApplication = await prisma.financingApplication.findUnique({
        where: {
          opportunityId_businessId: {
            opportunityId: opportunity.id,
            businessId: business.id
          }
        },
        include: applicationInclude
      });

      if (existingApplication) {
        const updated = await prisma.$transaction(async (tx) => {
          const app = await tx.financingApplication.update({
            where: { id: existingApplication.id },
            data: {
              status: existingApplication.status === 'Rejected' ? 'Under Review' : existingApplication.status,
              requestedAmount: req.body.requestedAmount ? Number(req.body.requestedAmount) : existingApplication.requestedAmount,
              purpose: req.body.purpose || existingApplication.purpose,
              termMonths: req.body.termMonths ? Number(req.body.termMonths) : existingApplication.termMonths,
              contactPhone: req.body.contactPhone || existingApplication.contactPhone,
              contactEmail: req.body.contactEmail || existingApplication.contactEmail,
              receivingAccountType: req.body.receivingAccountType || existingApplication.receivingAccountType,
              receivingBank: req.body.receivingBank || existingApplication.receivingBank,
              receivingAccountNumber: req.body.receivingAccountNumber || existingApplication.receivingAccountNumber,
              receivingMobileProvider: req.body.receivingMobileProvider || existingApplication.receivingMobileProvider,
              receivingMobileNumber: req.body.receivingMobileNumber || existingApplication.receivingMobileNumber,
              notes: req.body.notes || existingApplication.notes,
              documents: files.length > 0 ? {
                create: files.map((file, index) => ({
                  documentType: documentTypes[index] || file.originalname,
                  fileName: file.originalname,
                  mimeType: file.mimetype,
                  sizeBytes: file.size,
                  storageKey: file.storageKey,
                  content: null
                }))
              } : undefined
            },
            include: applicationInclude
          });
          return app;
        }, {
          maxWait: 15000,
          timeout: 45000
        });

        return successResponse(res, 'Application dossier updated and submitted successfully.', serializeApplication(updated), 200);
      }

      const application = await prisma.$transaction(async (tx) => {
        const created = await tx.financingApplication.create({
          data: {
            opportunityId: opportunity.id,
            businessId: business.id,
            status: 'Under Review',
            requestedAmount: req.body.requestedAmount ? Number(req.body.requestedAmount) : null,
            purpose: req.body.purpose || null,
            termMonths: req.body.termMonths ? Number(req.body.termMonths) : null,
            contactPhone: req.body.contactPhone || null,
            contactEmail: req.body.contactEmail || null,
            receivingAccountType: req.body.receivingAccountType || null,
            receivingBank: req.body.receivingBank || null,
            receivingAccountNumber: req.body.receivingAccountNumber || null,
            receivingMobileProvider: req.body.receivingMobileProvider || null,
            receivingMobileNumber: req.body.receivingMobileNumber || null,
            notes: req.body.notes || null,
            documents: {
              create: files.map((file, index) => ({
                documentType: documentTypes[index],
                fileName: file.originalname,
                mimeType: file.mimetype,
                sizeBytes: file.size,
                storageKey: file.storageKey,
                content: null
              }))
            }
          },
          include: applicationInclude
        });

        await tx.opportunity.update({
          where: { id: opportunity.id },
          data: { applicationsCount: { increment: 1 } }
        });
        return created;
      }, {
        maxWait: 15000,
        timeout: 45000
      });

      return successResponse(res, 'Application and documents submitted securely.', serializeApplication(application), 201);
    } catch (error) {
      await removeUploadedFiles(files);
      throw error;
    }
  }

  async getMyApplications(req, res) {
    const business = await prisma.business.findUnique({ where: { userId: req.user.id } });
    if (!business) return successResponse(res, 'Applications retrieved.', []);

    const applications = await prisma.financingApplication.findMany({
      where: { businessId: business.id },
      include: applicationInclude,
      orderBy: { submittedAt: 'desc' }
    });
    return successResponse(res, 'Applications retrieved.', applications.map(serializeApplication));
  }

  async getApplications(req, res) {
    const applications = await prisma.financingApplication.findMany({
      where: req.user.role === 'ADMIN' ? undefined : { opportunity: { authorId: req.user.id } },
      include: applicationInclude,
      orderBy: { submittedAt: 'desc' }
    });
    return successResponse(res, 'Bank application portfolio retrieved.', applications.map(serializeApplication));
  }

  async updateStatus(req, res) {
    const allowedStatuses = ['Submitted', 'Under Review', 'Approved', 'Rejected', 'Disbursed', 'Completed'];
    const {
      status,
      feedback,
      approvedAmount,
      interestRate,
      termMonths,
      monthlyInstallment,
      disburseNow
    } = req.body;
    const normalizedStatus = normalizeApplicationStatus(status);
    if (!allowedStatuses.includes(normalizedStatus)) throw new AppError('Invalid application status.', 400);
    if (!feedback?.trim()) throw new AppError('A formal review note is required.', 400);

    const existing = await prisma.financingApplication.findUnique({
      where: { id: req.params.id },
      include: applicationInclude
    });
    if (!existing) throw new AppError('Application not found.', 404);
    assertCanReview(req.user, existing.opportunity);

    const notesMeta = parseApplicationNotes(existing.notes);

    if (['Approved', 'Disbursed', 'Completed'].includes(normalizedStatus)) {
      const financial = calculateFinancialMetrics(
        {
          ...notesMeta,
          approvedAmount: approvedAmount !== undefined ? Number(approvedAmount) : notesMeta.approvedAmount,
          interestRate: interestRate !== undefined ? Number(interestRate) : notesMeta.interestRate,
          termMonths: termMonths !== undefined ? Number(termMonths) : notesMeta.termMonths,
          monthlyInstallment: monthlyInstallment !== undefined ? Number(monthlyInstallment) : notesMeta.monthlyInstallment
        },
        existing.requestedAmount,
        existing.termMonths,
        getPublishedRate(existing.opportunity)
      );

      notesMeta.approvedAmount = financial.approvedAmount;
      notesMeta.interestRate = financial.interestRate;
      notesMeta.termMonths = financial.termMonths;
      notesMeta.monthlyInstallment = financial.monthlyInstallment;
      notesMeta.totalPayable = financial.totalPayable;
      notesMeta.totalPaid = financial.totalPaid;
      notesMeta.remainingBalance = financial.remainingBalance;

      if (!notesMeta.nextDueDate) {
        const nextDue = new Date();
        nextDue.setDate(nextDue.getDate() + 30);
        notesMeta.nextDueDate = nextDue.toISOString().slice(0, 10);
      }

      if (disburseNow && !notesMeta.disbursed) {
        notesMeta.disbursed = true;
        notesMeta.disbursedAt = new Date().toISOString();
        notesMeta.disbursedAmount = financial.approvedAmount;
        notesMeta.disbursementRef = `DISB-${randomUUID().slice(0, 8).toUpperCase()}`;

        await prisma.businessLedgerEntry.create({
          data: {
            businessId: existing.businessId,
            kind: 'loan_disbursement',
            amount: financial.approvedAmount,
            category: 'Financing Inflow',
            description: `Loan Disbursement Received - ${existing.opportunity.title} [Ref: ${notesMeta.disbursementRef}]`,
            counterparty: existing.opportunity.institution,
            paymentMethod: 'Bank Transfer',
            status: 'Completed',
            metadata: {
              applicationId: existing.id,
              disbursementRef: notesMeta.disbursementRef
            },
            occurredAt: new Date()
          }
        }).catch(err => console.warn('Ledger disbursement entry warning:', err));
      }
    }

    const application = await prisma.financingApplication.update({
      where: { id: req.params.id },
      data: {
        status: normalizedStatus,
        feedback: feedback.trim(),
        notes: JSON.stringify(notesMeta)
      },
      include: applicationInclude
    });
    return successResponse(res, 'Application decision saved.', serializeApplication(application));
  }

  /**
   * POST /applications/:id/payments
   * - The borrowing SME submits the details of a repayment it made outside
   *   Elevata (MoMo, bank transfer, branch deposit). It is stored as
   *   "Pending Approval" and does not change the balance yet.
   * - The lending institution (or an admin) records a payment it received
   *   itself; that is completed immediately.
   */
  async createPayment(req, res) {
    const { id } = req.params;
    const existing = await prisma.financingApplication.findUnique({ where: { id }, include: applicationInclude });
    if (!existing) throw new AppError('Application not found.', 404);

    const isOwner = existing.business.userId === req.user.id;
    const isReviewer = canReview(req.user, existing.opportunity);
    if (!isOwner && !isReviewer) throw new AppError('Application not found.', 404);

    if (!['Approved', 'Disbursed'].includes(existing.status)) {
      throw new AppError('Payments can only be made on Approved or Disbursed financing.', 400);
    }

    const notesMeta = parseApplicationNotes(existing.notes);
    const financial = calculateFinancialMetrics(notesMeta, existing.requestedAmount, existing.termMonths, getPublishedRate(existing.opportunity));
    const payments = notesMeta.payments || [];
    const input = validatePaymentInput(req.body, { requireDetails: isOwner && !isReviewer });

    const pendingTotal = payments.filter(isPendingPayment).reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const available = Math.max(0, financial.remainingBalance - pendingTotal);
    if (input.amount > available) {
      throw new AppError(
        pendingTotal > 0
          ? `The amount is more than the balance still to pay (${available.toLocaleString()} RWF, after ${pendingTotal.toLocaleString()} RWF waiting for approval).`
          : `The amount is more than the remaining balance (${available.toLocaleString()} RWF).`,
        400
      );
    }
    const reference = input.reference || `BNK-${Date.now().toString(36).toUpperCase()}`;
    const duplicate = payments.find(
      (p) => p.status !== 'Rejected' && String(p.reference || '').trim().toLowerCase() === reference.toLowerCase()
    );
    if (duplicate) throw new AppError('A payment with this transaction reference was already submitted for this loan.', 409);

    const now = new Date().toISOString();
    const byBorrower = isOwner && !isReviewer;
    const payment = {
      id: `pay-${randomUUID().slice(0, 8)}`,
      amount: input.amount,
      method: input.method,
      reference,
      phoneNumber: input.phoneNumber,
      bankName: input.bankName,
      payerName: input.payerName || (byBorrower ? existing.business.ownerName || existing.business.businessName : 'Recorded by lender'),
      paidBy: input.payerName || (byBorrower ? existing.business.ownerName || existing.business.businessName || 'SME borrower' : 'Recorded by lender'),
      paidAt: now,
      submittedAt: now,
      submittedBy: byBorrower ? 'BORROWER' : 'LENDER',
      status: byBorrower ? 'Pending Approval' : 'Completed',
      notes: input.notes || (byBorrower ? 'Repayment submitted by borrower' : 'Repayment recorded by lender')
    };

    notesMeta.payments = [payment, ...payments];
    let status = existing.status;
    if (!byBorrower) {
      payment.reviewedAt = now;
      payment.reviewedBy = req.user.email;
      status = applyConfirmedPayment(notesMeta, financial, payment.amount, existing.status);
    }

    const application = await saveApplicationNotes(existing, notesMeta, status);
    if (!byBorrower) await recordRepaymentInLedger(existing, payment, notesMeta.remainingBalance);

    return successResponse(
      res,
      byBorrower
        ? 'Payment submitted. It is waiting for the lender to confirm receipt.'
        : `Payment of ${payment.amount.toLocaleString()} RWF recorded.`,
      serializeApplication(application),
      byBorrower ? 201 : 200
    );
  }

  /**
   * PATCH /applications/:id/payments/:paymentId/review
   * The lending institution confirms it received a submitted payment (the
   * balance is reduced then) or rejects it with a reason.
   */
  async reviewPayment(req, res) {
    const { id, paymentId } = req.params;
    const decision = String(req.body?.decision || '').toLowerCase();
    const note = String(req.body?.note || '').trim().slice(0, 500);
    if (!['confirm', 'reject'].includes(decision)) throw new AppError('Decision must be "confirm" or "reject".', 400);
    if (decision === 'reject' && !note) throw new AppError('Please give the borrower a reason for rejecting this payment.', 400);

    const existing = await prisma.financingApplication.findUnique({ where: { id }, include: applicationInclude });
    if (!existing) throw new AppError('Application not found.', 404);
    assertCanReview(req.user, existing.opportunity);

    const notesMeta = parseApplicationNotes(existing.notes);
    const payment = (notesMeta.payments || []).find((p) => p.id === paymentId);
    if (!payment) throw new AppError('Payment not found.', 404);
    if (!isPendingPayment(payment)) throw new AppError(`This payment was already ${String(payment.status).toLowerCase()}.`, 409);

    const now = new Date().toISOString();
    payment.reviewedAt = now;
    payment.reviewedBy = req.user.email;
    payment.reviewNote = note || null;

    let status = existing.status;
    if (decision === 'confirm') {
      const financial = calculateFinancialMetrics(notesMeta, existing.requestedAmount, existing.termMonths, getPublishedRate(existing.opportunity));
      if (Number(payment.amount) > financial.remainingBalance) {
        throw new AppError('This payment is more than the remaining balance. Reject it and ask the borrower to resubmit.', 400);
      }
      payment.status = 'Completed';
      payment.confirmedAt = now;
      status = applyConfirmedPayment(notesMeta, financial, Number(payment.amount), existing.status);
    } else {
      payment.status = 'Rejected';
    }

    const application = await saveApplicationNotes(existing, notesMeta, status);
    if (decision === 'confirm') await recordRepaymentInLedger(existing, payment, notesMeta.remainingBalance);

    return successResponse(
      res,
      decision === 'confirm' ? 'Payment confirmed. The loan balance has been updated.' : 'Payment rejected. The borrower can see your reason.',
      serializeApplication(application)
    );
  }

  async disburseApplication(req, res) {
    const { id } = req.params;
    const { disbursedAmount, notes } = req.body;

    const existing = await prisma.financingApplication.findUnique({
      where: { id },
      include: applicationInclude
    });
    if (!existing) throw new AppError('Application not found.', 404);
    assertCanReview(req.user, existing.opportunity);

    if (existing.status !== 'Approved' && existing.status !== 'Disbursed') {
      throw new AppError('Only Approved applications can be disbursed.', 400);
    }

    const notesMeta = parseApplicationNotes(existing.notes);
    const financial = calculateFinancialMetrics(notesMeta, existing.requestedAmount, existing.termMonths, getPublishedRate(existing.opportunity));

    const amount = Number(disbursedAmount) || financial.approvedAmount;
    notesMeta.disbursed = true;
    notesMeta.disbursedAt = new Date().toISOString();
    notesMeta.disbursedAmount = amount;
    notesMeta.disbursementRef = `DISB-${randomUUID().slice(0, 8).toUpperCase()}`;

    if (!notesMeta.nextDueDate) {
      const nextDue = new Date();
      nextDue.setDate(nextDue.getDate() + 30);
      notesMeta.nextDueDate = nextDue.toISOString().slice(0, 10);
    }

    const application = await prisma.financingApplication.update({
      where: { id },
      data: {
        status: 'Approved',
        feedback: notes ? `${existing.feedback || ''}\nDisbursement note: ${notes}`.trim() : existing.feedback,
        notes: JSON.stringify(notesMeta)
      },
      include: applicationInclude
    });

    await prisma.businessLedgerEntry.create({
      data: {
        businessId: existing.businessId,
        kind: 'loan_disbursement',
        amount,
        category: 'Financing Inflow',
        description: `Loan Disbursement Released - ${existing.opportunity.title} [Ref: ${notesMeta.disbursementRef}]`,
        counterparty: existing.opportunity.institution,
        paymentMethod: 'Bank Transfer',
        status: 'Completed',
        metadata: {
          applicationId: existing.id,
          disbursementRef: notesMeta.disbursementRef
        },
        occurredAt: new Date()
      }
    }).catch(err => console.warn('Ledger disbursement entry warning:', err));

    return successResponse(res, 'Loan disbursement recorded and funds marked as released.', serializeApplication(application));
  }

  async downloadDocument(req, res) {
    const document = await prisma.applicationDocument.findFirst({
      where: { id: req.params.documentId, applicationId: req.params.id },
      include: { application: { include: { business: true, opportunity: { select: { authorId: true } } } } }
    });
    if (!document) throw new AppError('Document not found.', 404);

    const ownsDocument = document.application.business.userId === req.user.id;
    if (!ownsDocument && !canReview(req.user, document.application.opportunity)) {
      throw new AppError('Document not found.', 404);
    }

    res.setHeader('Content-Type', document.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'unsafe-inline'; sandbox");
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(document.fileName)}`);
    if (document.content) {
      // Legacy: bytes stored in the database before R2.
      return res.send(document.content);
    }

    if (isR2Key(document.storageKey)) {
      let object;
      try {
        object = await getObject(document.storageKey);
      } catch {
        throw new AppError('The stored document file is unavailable.', 404);
      }
      if (object.ContentLength) res.setHeader('Content-Length', String(object.ContentLength));
      object.Body.on('error', () => res.destroy());
      return object.Body.pipe(res);
    }

    // Backward compatibility for files uploaded before database-backed storage.
    const filePath = path.resolve(process.cwd(), 'uploads', 'applications', path.basename(document.storageKey));
    try {
      await fs.access(filePath);
    } catch {
      throw new AppError('The stored document file is unavailable.', 404);
    }
    return res.sendFile(filePath);
  }

  async addDocuments(req, res) {
    let files = req.files || [];
    try {
      const business = await prisma.business.findUnique({ where: { userId: req.user.id } });
      if (!business) throw new AppError('Complete your business profile before managing documents.', 400);

      const application = await prisma.financingApplication.findFirst({
        where: { id: req.params.id, businessId: business.id }
      });
      if (!application) throw new AppError('Application not found or unauthorized.', 404);

      if (!files.length) throw new AppError('No document files provided.', 400);

      let documentTypes = [];
      try {
        documentTypes = req.body.documentTypes ? JSON.parse(req.body.documentTypes) : [];
      } catch {
        documentTypes = [];
      }

      files = await storeFilesInR2(files);

      await prisma.$transaction(async (tx) => {
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const docType = documentTypes[i] || file.originalname;
          await tx.applicationDocument.create({
            data: {
              applicationId: application.id,
              documentType: docType,
              fileName: file.originalname,
              mimeType: file.mimetype,
              sizeBytes: file.size,
              storageKey: file.storageKey,
              content: null
            }
          });
        }
      });

      const updated = await prisma.financingApplication.findUnique({
        where: { id: application.id },
        include: applicationInclude
      });
      return successResponse(res, 'Documents uploaded successfully.', serializeApplication(updated));
    } catch (error) {
      await removeUploadedFiles(files);
      throw error;
    }
  }
}

export default new ApplicationController();
