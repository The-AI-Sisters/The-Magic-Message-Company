const encoder = new TextEncoder();

async function validSignature(payload, header, secret) {
  const fields = (header || '').split(',');
  const timestamp = fields.find(field => field.startsWith('t='))?.slice(2);
  if (!/^\d+$/.test(timestamp || '') || Math.abs(Date.now()/1000 - Number(timestamp)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['verify']);
  for (const field of fields) {
    if (!/^v1=[a-f\d]{64}$/i.test(field)) continue;
    const signature = Uint8Array.from(field.slice(3).match(/../g), value => parseInt(value, 16));
    if (await crypto.subtle.verify('HMAC', key, signature, encoder.encode(timestamp + '.' + payload))) return true;
  }
  return false;
}

export function onRequestPost(context) { return handlePayment(context, false); }

export async function handlePayment({request, env}, live) {
  const bucket = live ? env.LIVE_ORDERS : env.ORDERS;
  const link = live ? env.LIVE_STRIPE_PAYMENT_LINK_ID : env.STRIPE_PAYMENT_LINK_ID;
  const signingSecret = live ? env.LIVE_STRIPE_WEBHOOK_SECRET : env.STRIPE_WEBHOOK_SECRET || env['STRIPE-WEBHOOK-SECRET'];
  const missing = [...(!link ? ['payment link'] : []), ...(!bucket ? ['orders bucket'] : [])];
  if (!signingSecret) missing.push('STRIPE_WEBHOOK_SECRET');
  if (missing.length) {
    console.error('Webhook setup pending. Missing: ' + missing.join(', '));
    return new Response('Setup pending. Missing: ' + missing.join(', '), {status:503});
  }
  const payload = await request.text();
  if (!await validSignature(payload, request.headers.get('Stripe-Signature'), signingSecret)) return new Response('Invalid signature', {status:400});
  const event = JSON.parse(payload);
  const done = () => new Response(null, {status:204});
  if (event.livemode !== live || !['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)) return done();
  const session = event.data.object;
  if (session.payment_link !== link || session.payment_status !== 'paid' || session.currency !== 'gbp' || session.amount_total !== 500 || session.mode !== 'payment') return done();
  const reference = session.client_reference_id;
  if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(reference || '')) return done();
  const saved = await bucket.get('requests/' + reference + '.json');
  if (!saved) return done();
  const order = await saved.json();
  if (order.reference !== reference || order.occasion !== 'santa') return done();
  await bucket.put((live ? 'payments/' : 'sandbox-payments/') + reference + '.json', JSON.stringify({reference, sessionId:session.id, amount:500, currency:'gbp', paymentStatus:'paid', eventId:event.id}), {onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
  if (!live && order.email?.toLowerCase() !== 'emma@ellacreative.co.uk') return done();
  if (!env.ORDER_EMAIL_SECRET || !env.ORDER_EMAIL_URL) return new Response('Email setup pending', {status:503});
  const {buyer, recipient, email, pronunciation, message} = order;
  const response = await fetch(env.ORDER_EMAIL_URL, {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({secret: env.ORDER_EMAIL_SECRET, mode:live ? 'live' : 'sandbox', order:{reference, buyer, recipient, email, pronunciation, message}})
  });
  if (!response.ok || (await response.text()).trim() !== 'sent') {
    return new Response('Email delivery pending', {status:503});
  }
  return done();
}
