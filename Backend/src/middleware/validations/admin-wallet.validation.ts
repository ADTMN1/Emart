import { body, param } from 'express-validator';
import { validate } from '../validator';

const sellerIdParam = param('sellerId')
  .isUUID()
  .withMessage('Invalid seller ID.');

export const sellerWalletParamValidation = [sellerIdParam, validate];

export const adjustSellerBalanceValidation = [
  sellerIdParam,
  body('action')
    .exists({ checkFalsy: true })
    .withMessage('Adjustment action is required.')
    .bail()
    .isIn(['ADD', 'DEDUCT'])
    .withMessage('Action must be ADD or DEDUCT.'),
  body('amount')
    .exists({ checkFalsy: true })
    .withMessage('Amount is required.')
    .bail()
    .isFloat({ gt: 0, max: 1000000 })
    .withMessage('Amount must be greater than zero and at most 1000000.'),
  body('reason')
    .exists({ checkFalsy: true })
    .withMessage('A reason is required.')
    .bail()
    .isString()
    .withMessage('Reason must be a string.')
    .bail()
    .trim()
    .isLength({ min: 3, max: 500 })
    .withMessage('Reason must be between 3 and 500 characters.'),
  validate,
];
