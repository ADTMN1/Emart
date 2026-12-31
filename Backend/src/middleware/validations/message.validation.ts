import { body } from 'express-validator';
import { MESSAGE_MAX_LENGTH } from '../../services/message.service';

export const sendMessageValidation = [
  body('body')
    .optional({ nullable: true })
    .isString()
    .withMessage('Message must be a string.')
    .bail()
    .customSanitizer((value: string) => (typeof value === 'string' ? value.trim() : ''))
    .isLength({ max: MESSAGE_MAX_LENGTH })
    .withMessage(`Message must be at most ${MESSAGE_MAX_LENGTH} characters.`),
];

export const createConversationValidation = [
  body('sellerId')
    .exists({ checkFalsy: true })
    .withMessage('Seller ID is required.')
    .bail()
    .isString()
    .withMessage('Seller ID must be a string.'),
];

export const startSellerConversationValidation = [
  body('orderId')
    .optional({ nullable: true })
    .isString()
    .withMessage('Order ID must be a string.'),
  body('subject')
    .optional({ nullable: true })
    .isString()
    .withMessage('Subject must be a string.')
    .bail()
    .isLength({ max: 120 })
    .withMessage('Subject must be at most 120 characters.'),
  ...sendMessageValidation,
];
