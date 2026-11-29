/**
 * 捕获 PayPal 订单并在捕获成功后安全更新 WooCommerce 订单及上报经营分析埋点
 */
import type { APIRoute } from 'astro';
import { getEnv, validateEnv } from '../../../lib/env';
import { trackServerEvent } from '../../../lib/analytics';

export const prerender = false;

interface RequestBody {
  paypalOrderId: string;
  orderId: number;
}

const FX_TO_USD: Record<string, number> = {
  USD: 1,
  EUR: 1.087,
  GBP: 1.266,
  CAD: 0.735,
  AUD: 0.65,
  JPY: 0.0067,
};

function toUsdAmount(amount: number, currency: string): number {
  const cur = String(currency || 'USD').toUpperCase();
  if (cur === 'USD') return Number(amount.toFixed(2));
  const rate = FX_TO_USD[cur] || 1;
  return Number((amount * rate).toFixed(2));
}

export const POST: APIRoute = async ({ request, locals }) => {
  try {
    const env = getEnv(locals);
    const validation = validateEnv(env, true);

    if (!validation.valid) {
      return new Response(
        JSON.stringify({ error: 'Server configuration error' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const PAYPAL_MODE = env.PAYPAL_MODE || 'sandbox';
    const PAYPAL_API_URL = PAYPAL_MODE === 'live'
      ? 'https://api-m.paypal.com'
      : 'https://api-m.sandbox.paypal.com';

    const { paypalOrderId, orderId } = await request.json() as RequestBody;

    if (!paypalOrderId || !orderId) {
      return new Response(
        JSON.stringify({ error: 'Missing required parameters' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const wcAuth = btoa(`${env.WC_CONSUMER_KEY}:${env.WC_CONSUMER_SECRET}`);

    // 1. 幂等性验证：先检查订单状态并读取订单元数据
    let existingOrder: any = null;
    const checkRes = await fetch(`${env.WC_STORE_URL}/wp-json/wc/v3/orders/${orderId}`, {
      headers: { 'Authorization': `Basic ${wcAuth}` }
    });

    if (checkRes.ok) {
      existingOrder = await checkRes.json();
      if (existingOrder.status === 'processing' || existingOrder.status === 'completed') {
        return new Response(
          JSON.stringify({ success: true, message: 'Already processed', captureId: existingOrder.transaction_id }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    // 2. 获取 PayPal Access Token
    const authRes = await fetch(`${PAYPAL_API_URL}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': `Basic ${btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`)}`,
      },
      body: 'grant_type=client_credentials',
    });

    if (!authRes.ok) throw new Error('PayPal authorization failed');
    const authData = await authRes.json();

    // 3. 执行捕获
    const captureRes = await fetch(`${PAYPAL_API_URL}/v2/checkout/orders/${paypalOrderId}/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${authData.access_token}`,
      },
    });

    const captureData = await captureRes.json();

    if (!captureRes.ok) {
      console.error('❌ PayPal Capture Error:', captureData);
      return new Response(
        JSON.stringify({
          error: 'Capture rejected',
          paypalError: {
            name: captureData.name,
            message: captureData.message,
            details: captureData.details || []
          }
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const captureObj = captureData.purchase_units?.[0]?.payments?.captures?.[0];
    const captureId = captureObj?.id || captureData.id;
    console.log('✅ PayPal 捕获成功，Capture ID:', captureId);

    // 4. 同步更新 WooCommerce 订单状态
    console.log(`📦 正在同步更新 WooCommerce 订单 ${orderId} 为 processing...`);

    const wcUpdateRes = await fetch(`${env.WC_STORE_URL}/wp-json/wc/v3/orders/${orderId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Basic ${wcAuth}`,
      },
      body: JSON.stringify({
        status: 'processing',
        set_paid: true,
        payment_method: 'paypal',
        payment_method_title: 'PayPal',
        transaction_id: captureId,
        meta_data: [
          { key: '_paypal_capture_id', value: captureId },
          { key: '_paypal_payment_status', value: 'COMPLETED' },
          { key: '_paypal_captured_at', value: new Date().toISOString() },
          { key: '_eb_analytics_paid_reported', value: 'yes' },
        ]
      }),
    });

    const updatedOrder = wcUpdateRes.ok ? await wcUpdateRes.json() : existingOrder;

    // 5. 上报 order_paid 到经营分析看板（仅当订单首次完成支付时上报一次）
    const metaList = Array.isArray(updatedOrder?.meta_data) ? updatedOrder.meta_data : [];
    const savedVisitorId = metaList.find((m: any) => m.key === '_eb_visitor_id')?.value || null;
    let savedGeo: any = {};
    try {
      const geoRaw = metaList.find((m: any) => m.key === '_eb_analytics_geo')?.value;
      if (geoRaw) savedGeo = JSON.parse(geoRaw);
    } catch {}

    const cf = (request as any).cf || {};
    const rawAmount = parseFloat(captureObj?.amount?.value || updatedOrder?.total || '0') || 0;
    const rawCurrency = captureObj?.amount?.currency_code || updatedOrder?.currency || 'USD';

    const orderItems = Array.isArray(updatedOrder?.line_items) ? updatedOrder.line_items : [];

    await trackServerEvent({
      eventType: 'order_paid',
      orderId: String(orderId),
      userId: updatedOrder?.billing?.email || null,
      visitorId: savedVisitorId || savedGeo.visitorId || null,
      country:
        savedGeo.country ||
        cf.country ||
        request.headers.get('cf-ipcountry') ||
        updatedOrder?.billing?.country ||
        'UNKNOWN',
      ip: savedGeo.ip || request.headers.get('cf-connecting-ip') || '',
      lat: savedGeo.lat ?? (cf.latitude ? Number(cf.latitude) : null),
      lng: savedGeo.lng ?? (cf.longitude ? Number(cf.longitude) : null),
      paymentMethod: 'paypal',
      amount: toUsdAmount(rawAmount, rawCurrency),
      currency: 'USD',
      meta: {
        items: orderItems.map((it: any) => ({
          title: it.name || it.title || '',
          qty: Number(it.quantity) || 1,
          price: Number(it.price || 0),
          image: it.image?.src || (typeof it.image === 'string' ? it.image : ''),
        })),
      },
    });

    return new Response(
      JSON.stringify({ success: true, captureId: captureId, status: 'COMPLETED' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  } catch (error: any) {
    console.error('❌ Capture Order Failed:', error);
    return new Response(
      JSON.stringify({ error: 'Capture Error', message: error.message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};