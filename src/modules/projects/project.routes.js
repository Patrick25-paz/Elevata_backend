import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { successResponse } from '../../utils/response.js';
import projectService from './project.service.js';

const router = Router();
router.use(authenticate, authorize('BUSINESS'));

const handle = (message, fn, status = 200) => async (req, res, next) => {
  try {
    return successResponse(res, message, await fn(req), status);
  } catch (error) {
    return next(error);
  }
};

router.get('/', handle('Projects retrieved', async (req) => ({ projects: await projectService.list(req.user.id) })));
router.post('/', handle('Project created', async (req) => ({ project: await projectService.create(req.user.id, req.body) }), 201));
router.get('/:id', handle('Project retrieved', async (req) => ({ project: await projectService.get(req.user.id, req.params.id) })));
router.patch('/:id', handle('Project updated', async (req) => ({ project: await projectService.update(req.user.id, req.params.id, req.body) })));
router.delete('/:id', handle('Project deleted', async (req) => projectService.remove(req.user.id, req.params.id)));

router.post('/:id/milestones', handle('Milestone added', async (req) => ({ project: await projectService.addMilestone(req.user.id, req.params.id, req.body) }), 201));
router.patch('/:id/milestones/:milestoneId', handle('Milestone updated', async (req) => ({ project: await projectService.updateMilestone(req.user.id, req.params.id, req.params.milestoneId, req.body) })));
router.delete('/:id/milestones/:milestoneId', handle('Milestone deleted', async (req) => ({ project: await projectService.removeMilestone(req.user.id, req.params.id, req.params.milestoneId) })));

router.post('/:id/payments', handle('Payment recorded', async (req) => ({ project: await projectService.recordPayment(req.user.id, req.params.id, req.body) }), 201));

export default router;
