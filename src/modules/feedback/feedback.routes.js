import { Router } from 'express';
import feedbackController from './feedback.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';

const router = Router();

// Retrieve tickets with filters (?role=...&status=...&priority=...&search=...)
router.get('/', authenticate, feedbackController.getTickets);

// Retrieve single ticket by ID
router.get('/:id', authenticate, feedbackController.getTicketById);

// Submit new feedback ticket
router.post('/', authenticate, feedbackController.createTicket);

// Send reply chat message in a ticket
router.post('/:id/messages', authenticate, feedbackController.addMessage);

// Update ticket status
router.patch('/:id/status', authenticate, authorize('ADMIN'), feedbackController.updateStatus);

// Update ticket priority
router.patch('/:id/priority', authenticate, authorize('ADMIN'), feedbackController.updatePriority);

// Mark ticket as read
router.patch('/:id/read', authenticate, feedbackController.markAsRead);

// Delete ticket (Admin only)
router.delete('/:id', authenticate, authorize('ADMIN'), feedbackController.deleteTicket);

export default router;
