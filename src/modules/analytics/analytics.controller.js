import analyticsService from './analytics.service.js';
import { successResponse } from '../../utils/response.js';

class AnalyticsController {
  /** Admin: platform usage, SME and institution rankings, opportunities and applications. */
  async getPlatformAnalytics(req, res, next) {
    try {
      const days = req.query.days === undefined ? 30 : parseInt(req.query.days, 10);
      const data = await analyticsService.getPlatformAnalytics({ days: Number.isNaN(days) ? 30 : days });
      return successResponse(res, 'Platform analytics retrieved successfully', data);
    } catch (error) {
      next(error);
    }
  }
}

export default new AnalyticsController();
