import { Router } from 'express';
import financialDemoController from './financialDemo.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';

const router = Router();

// Every demo endpoint needs a signed-in user; resetting the demo data is admin-only.
router.use(authenticate);

// Metadata & seed info
router.get('/meta', financialDemoController.getDemoMeta);

// SME Loans & Statement endpoints
router.get('/sme/overview', financialDemoController.getSmeOverview);
router.get('/sme/loans', financialDemoController.getSmeLoans);
router.get('/sme/loans/:loanId', financialDemoController.getLoanDetails);
router.get('/sme/loans/:loanId/statement', financialDemoController.getLoanStatement);
router.post('/sme/loans/repay', financialDemoController.repayLoan);

// FI Underwriting & Disbursement endpoints
router.get('/fi/overview', financialDemoController.getFiOverview);
router.get('/fi/applications', financialDemoController.getFiApplications);
router.get('/fi/loans', financialDemoController.getFiLoans);
router.patch('/fi/applications/:applicationId/underwrite', financialDemoController.underwriteApplication);
router.post('/fi/loans/:loanId/disburse', financialDemoController.disburseLoan);

// Digital Financial Services Marketplace
router.get('/services', financialDemoController.getServices);
router.post('/services', financialDemoController.publishService);
router.patch('/services/:serviceId', financialDemoController.updateService);
router.post('/services/connect', financialDemoController.connectService);

// API Integration Monitor logs & category test handshakes
router.get('/api-logs', financialDemoController.getApiLogs);
router.post('/simulate-handshake', financialDemoController.simulateCategoryHandshake);

// Demo Environment Reset
router.post('/reset', authorize('ADMIN'), financialDemoController.resetDemo);

export default router;
