import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import messageController from '../controllers/message.controller';

const router = Router();
router.use(authenticate);

router.get(
  '/:conversationId/attachments/:attachmentId',
  messageController.downloadAttachment.bind(messageController),
);

export default router;
