import { Router } from 'express';
import aiController from './ai.controller.js';
import { authenticate } from '../../middleware/authenticate.js';

import { aiLimiter } from '../../middleware/rateLimits.js';

const router = Router();

// Protect all AI endpoints with authentication
router.use(authenticate);

router.post('/chat', aiLimiter, (req, res, next) => aiController.chatWithBot(req, res, next));
router.get('/suggestions', (req, res, next) => aiController.getSuggestions(req, res, next));

export default router;
