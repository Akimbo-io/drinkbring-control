/**
 * What to answer CloudCart after a webhook (POST /api/cloudcart/webhook).
 *
 * CloudCart switches a webhook OFF after 5 failed retries, and at once on most
 * 4xx answers (https://cloudcart.dev/docs/webhooks). The handler used to answer
 * 500 whenever processing failed, so one bad stretch turned the product
 * webhooks off for good: `product.updated` on 10 Jul 2026 (duplicate key),
 * `product.created` on 5 Oct and `product.deleted` on 13 Oct 2026 (the shop API
 * answering 402 while its bill was unpaid). Nobody noticed; the dashboard then
 * only learned of shop changes at the nightly sync.
 *
 * Rule: once the event is saved in `cloudcart_webhook_events` (with its error),
 * answer 200. The nightly full sync reconciles whatever this one missed. Ask
 * for a retry (500) only when processing failed AND nothing was saved.
 *
 * Pure function, shared by the route and scripts/_webhook-ack.test.mts.
 */
export function webhookAckStatus(input: {
  /** The audit row was written (we hold a log id). */
  logged: boolean;
  /** Processing error text, or null / "" when processing went fine. */
  dispatchError: string | null;
}): 200 | 500 {
  if (!input.dispatchError) return 200;
  return input.logged ? 200 : 500;
}
