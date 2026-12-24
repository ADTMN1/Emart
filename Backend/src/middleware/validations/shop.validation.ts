import { param } from 'express-validator';
import { validate } from '../validator';

export const shopParamValidation = [param('sellerId').isUUID().withMessage('Invalid shop ID'), validate];
