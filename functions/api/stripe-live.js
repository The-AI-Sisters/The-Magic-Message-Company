import {handlePayment} from './stripe-webhook.js';

export function onRequestPost(context) {
  return handlePayment(context, true);
}
