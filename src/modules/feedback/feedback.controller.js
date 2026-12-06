import { AppError } from '../../utils/errors.js';
import feedbackService from './feedback.service.js';
import { successResponse, createdResponse } from '../../utils/response.js';

/**
 * Loads a ticket the user may see: admins see all, everyone else only their own.
 * Answers "not found" for other people's tickets so ids cannot be probed.
 */
async function loadVisibleTicket(id, user) {
  const ticket = await feedbackService.getTicketById(id);
  const owns = ticket && (ticket.senderId === user.id || (ticket.senderEmail && ticket.senderEmail === user.email));
  if (!ticket || (user.role !== 'ADMIN' && !owns)) throw new AppError('Feedback ticket not found', 404);
  return ticket;
}

class FeedbackController {
  /**
   * GET /api/feedback
   */
  async getTickets(req, res, next) {
    try {
      const { role, status, priority, senderId, search } = req.query;

      const isNonAdmin = req.user.role !== 'ADMIN';

      const filters = {
        role: isNonAdmin ? req.user.role : role,
        status,
        priority,
        senderId: isNonAdmin ? req.user.id : senderId,
        senderEmail: isNonAdmin ? req.user.email : undefined,
        search
      };

      const tickets = await feedbackService.getTickets(filters);
      return successResponse(res, 'Feedback tickets retrieved successfully', tickets);
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/feedback/:id
   */
  async getTicketById(req, res, next) {
    try {
      const ticket = await loadVisibleTicket(req.params.id, req.user);
      return successResponse(res, 'Feedback ticket retrieved successfully', ticket);
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/feedback
   */
  async createTicket(req, res, next) {
    try {
      // Who sent it always comes from the signed-in account, never from the request body.
      const payload = {
        ...req.body,
        senderId: req.user.id,
        senderRole: req.user.role,
        senderEmail: req.user.email
      };

      const newTicket = await feedbackService.createTicket(payload);
      return createdResponse(res, 'Feedback submitted successfully', newTicket);
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/feedback/:id/messages
   */
  async addMessage(req, res, next) {
    try {
      const ticket = await loadVisibleTicket(req.params.id, req.user);
      const payload = {
        ...req.body,
        senderId: req.user.id,
        senderRole: req.user.role
      };

      const updatedTicket = await feedbackService.addMessage(ticket.id, payload);
      return successResponse(res, 'Message added successfully', updatedTicket);
    } catch (err) {
      next(err);
    }
  }

  /**
   * PATCH /api/feedback/:id/status
   */
  async updateStatus(req, res, next) {
    try {
      const { id } = req.params;
      const { status } = req.body;
      const updated = await feedbackService.updateStatus(id, status);
      return successResponse(res, 'Status updated successfully', updated);
    } catch (err) {
      next(err);
    }
  }

  /**
   * PATCH /api/feedback/:id/priority
   */
  async updatePriority(req, res, next) {
    try {
      const { id } = req.params;
      const { priority } = req.body;
      const updated = await feedbackService.updatePriority(id, priority);
      return successResponse(res, 'Priority updated successfully', updated);
    } catch (err) {
      next(err);
    }
  }

  /**
   * PATCH /api/feedback/:id/read
   */
  async markAsRead(req, res, next) {
    try {
      const ticket = await loadVisibleTicket(req.params.id, req.user);
      await feedbackService.markAsRead(ticket.id, req.user.role === 'ADMIN' ? 'ADMIN' : req.user.role);
      return successResponse(res, 'Marked as read successfully');
    } catch (err) {
      next(err);
    }
  }

  /**
   * DELETE /api/feedback/:id
   */
  async deleteTicket(req, res, next) {
    try {
      const { id } = req.params;
      const result = await feedbackService.deleteTicket(id);
      return successResponse(res, 'Ticket deleted successfully', result);
    } catch (err) {
      next(err);
    }
  }
}

export default new FeedbackController();
