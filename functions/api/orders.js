export async function onRequestPost({request,env}) {
  const reject = () => new Response('Invalid request', {status:400});
  if (request.headers.get('origin') !== new URL(request.url).origin) return reject();
  let data;
  try { data=await request.json(); } catch { return reject(); }
  if (!data || !['santa','birthday','other'].includes(data.occasion) || !/^[0-9a-f-]{36}$/.test(data.reference)) return reject();
  if (data.policyAccepted !== true || typeof data.marketingOptIn !== 'boolean') return reject();
  const order={reference:data.reference,occasion:data.occasion,policyAccepted:true,marketingOptIn:data.marketingOptIn,consentVersion:'terms-and-privacy-2026-12-01'};
  for (const [key,max] of Object.entries({buyer:80,recipient:80,email:254,pronunciation:100,message:800})) {
    if (typeof data[key]!=='string' || data[key].length>max || (key!=='pronunciation' && !data[key].trim())) return reject();
    order[key]=data[key].trim();
  }
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(order.email)) return reject();
  const live = Boolean(env.LIVE_ORDERS);
  if (live && (!env.LIVE_STRIPE_WEBHOOK_SECRET || !env.LIVE_STRIPE_PAYMENT_LINK_ID || !env.ORDER_EMAIL_SECRET || !env.ORDER_EMAIL_URL)) return new Response("Checkout unavailable", {status:503});
  const bucket = live ? env.LIVE_ORDERS : env.ORDERS;
  order.reference = crypto.randomUUID();
  await bucket.put('requests/'+order.reference+'.json',JSON.stringify({...order,received:new Date().toISOString()}),{onlyIf:{etagDoesNotMatch:'*'}});
  let checkoutUrl = null;
  if (order.occasion === 'santa') {
    const checkout = new URL(live ? 'https://buy.stripe.com/dRm7sKdeDdsjfHO54i14400' : 'https://buy.stripe.com/test_9B64gBgoCe8u2nNfka5gc00');
    checkout.searchParams.set('client_reference_id', order.reference);
    checkoutUrl = checkout.href;
  }
  return Response.json({checkoutUrl,reference:order.reference}, {status:201});
}
