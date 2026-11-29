/**
 * 主动向 Airwallex 查询 PaymentIntent 状态，确认 SUCCEEDED 后安全更新 WooCommerce 订单及上报经营分析埋点
 */
import type { APIRoute } from 'astro';
import { getEnv, validateAirwallexEnv } from '../../../lib/env';
import { getAirwallexAccessToken, getAirwallexBaseUrl } from '../../../lib/airwallex';
import { trackServerEvent } from '../../../lib/analytics';

export const prerender = false;

interface RequestBody {
  intentId: string;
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
    const validation = validateAirwallexEnv(env);

    if (!validation.valid) {
      return new Response(JSON.stringify({ error: 'Server configuration error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { intentId, orderId } = (await request.json()) as RequestBody;
    if (!intentId || !orderId) {
      return new Response(JSON.stringify({ error: 'Missing required parameters' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const wcAuth = btoa(`${env.WC_CONSUMER_KEY}:${env.WC_CONSUMER_SECRET}`);

    // 1. 幂等校验：若订单已由 Webhook 或前一次请求更新过，直接返回成功且不再重复上报
    let existingOrder: any = null;
    const checkRes = await fetch(`${env.WC_STORE_URL}/wp-json/wc/v3/orders/${orderId}`, {
      headers: { Authorization: `Basic ${wcAuth}` },
    });
    if (checkRes.ok) {
      existingOrder = await checkRes.json();
      if (existingOrder.status === 'processing' || existingOrder.status === 'completed' || existingOrder.status === 'refunded') {
        return new Response(
          JSON.stringify({
            success: true,
            status: 'SUCCEEDED',
            transactionId: existingOrder.transaction_id || intentId,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    // 2. 调用 Airwallex Retrieve PaymentIntent 接口向官方核实真实支付结果
    const token = await getAirwallexAccessToken(env);
    const awxBaseUrl = getAirwallexBaseUrl(env);

    const retrieveRes = await fetch(`${awxBaseUrl}/api/v1/pa/payment_intents/${encodeURIComponent(intentId)}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });

    const intentData = await retrieveRes.json();
    if (!retrieveRes.ok) {
      return new Response(
        JSON.stringify({ error: 'Failed to retrieve PaymentIntent', details: intentData }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const awxStatus = String(intentData.status || '').toUpperCase();
    const attemptId = intentData.latest_payment_attempt?.id || intentData.id;

    if (awxStatus === 'SUCCEEDED') {
      const wcUpdateRes = await fetch(`${env.WC_STORE_URL}/wp-json/wc/v3/orders/${orderId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${wcAuth}`,
        },
        body: JSON.stringify({
          status: 'processing',
          set_paid: true,
          payment_method: 'airwallex_card',
          payment_method_title: 'Credit / Debit Card (Airwallex)',
          transaction_id: attemptId,
          meta_data: [
            { key: '_airwallex_intent_id', value: intentData.id },
            { key: '_airwallex_attempt_id', value: attemptId },
            { key: '_airwallex_payment_status', value: 'SUCCEEDED' },
            { key: '_airwallex_captured_at', value: new Date().toISOString() },
            { key: '_eb_analytics_paid_reported', value: 'yes' },
          ],
        }),
      });

      const updatedOrder = wcUpdateRes.ok ? await wcUpdateRes.json() : existingOrder;

      // 3. 首次支付成功，上报 order_paid（与 webhook.ts 严格互斥防重）
      const metaList = Array.isArray(updatedOrder?.meta_data) ? updatedOrder.meta_data : [];
      const savedVisitorId =
        metaList.find((m: any) => m.key === '_eb_visitor_id')?.value ||
        intentData.metadata?.eb_visitor_id ||
        null;
      let savedGeo: any = {};
      try {
        const geoRaw = metaList.find((m: any) => m.key === '_eb_analytics_geo')?.value;
        if (geoRaw) savedGeo = JSON.parse(geoRaw);
      } catch {}

      const cf = (request as any).cf || {};
      const rawAmount = parseFloat(String(intentData.amount || updatedOrder?.total || '0')) || 0;
      const rawCurrency = String(intentData.currency || updatedOrder?.currency || 'USD').toUpperCase();

      const orderItems = Array.isArray(updatedOrder?.line_items) ? updatedOrder.line_items : [];

      await trackServerEvent({
        eventType: 'order_paid',
        orderId: String(orderId),
        userId: updatedOrder?.billing?.email || intentData.customer?.email || null,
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
        paymentMethod: 'airwallex_card',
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
        JSON.stringify({ success: true, status: 'SUCCEEDED', transactionId: attemptId }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const failureMsg =
      intentData.latest_payment_attempt?.failure_details?.message ||
      intentData.latest_payment_attempt?.authentication_data?.ds_data?.challenge_status ||
      `Payment status: ${awxStatus}`;

    return new Response(
      JSON.stringify({
        success: false,
        status: awxStatus,
        message: failureMsg,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (error: any) {
    console.error('❌ Airwallex Confirm Order Error:', error);
    return new Response(
      JSON.stringify({ error: 'Confirm Error', message: error.message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};