import type { APIRoute } from 'astro';
import { getEnv } from '../../../lib/env';

export const prerender = false;

export const GET: APIRoute = async ({ params, locals }) => {
  const productId = parseInt(params.productId || '0', 10);
  if (!productId) {
    return new Response(JSON.stringify({ success: false, message: 'Invalid product ID' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const env = getEnv(locals);
    const wcBase = (env.WC_STORE_URL || 'https://api.ebbellejewelry.com').replace(/\/$/, '');

    const res = await fetch(`${wcBase}/wp-json/custom/v1/reviews?product_id=${productId}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`WP reviews endpoint error: ${res.status}`);
    }

    const data = await res.json();
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=60, s-maxage=300',
      },
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        success: true,
        reviews: [],
        totalCount: 0,
        averageRating: '5.0',
        breakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
};

export const POST: APIRoute = async ({ params, request, cookies, locals }) => {
  const productId = parseInt(params.productId || '0', 10);
  if (!productId) {
    return new Response(JSON.stringify({ success: false, message: 'Invalid product ID' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const env = getEnv(locals);
    const wcBase = (env.WC_STORE_URL || 'https://api.ebbellejewelry.com').replace(/\/$/, '');

    const incomingForm = await request.formData();
    const loggedUserId = cookies.get('user_id')?.value || '';
    const loggedUserEmail = cookies.get('user_email')?.value || '';

    const rating = String(incomingForm.get('rating') || '5');
    const content = String(incomingForm.get('content') || '');
    const reviewerName = String(incomingForm.get('reviewer_name') || '');
    const reviewerEmail = String(incomingForm.get('reviewer_email') || loggedUserEmail);
    const variantLabel = String(incomingForm.get('variant_label') || '');

    const imageFiles = incomingForm
      .getAll('images')
      .filter((f): f is File => f instanceof File && f.size > 0);

    let wpRes: Response;

    if (imageFiles.length > 0) {
      // 有图片时使用 multipart/form-data 上传
      const forwardForm = new FormData();
      forwardForm.append('product_id', String(productId));
      forwardForm.append('rating', rating);
      forwardForm.append('content', content);
      forwardForm.append('reviewer_name', reviewerName);
      forwardForm.append('reviewer_email', reviewerEmail);
      forwardForm.append('variant_label', variantLabel);
      if (loggedUserId) forwardForm.append('user_id', loggedUserId);

      for (const file of imageFiles) {
        forwardForm.append('images[]', file, file.name);
      }

      wpRes = await fetch(`${wcBase}/wp-json/custom/v1/submit-review`, {
        method: 'POST',
        body: forwardForm,
        signal: AbortSignal.timeout(12000),
      });
    } else {
      // 纯文字评价直接发轻量 JSON，彻底避免本地 multipart 边界阻塞
      wpRes = await fetch(`${wcBase}/wp-json/custom/v1/submit-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product_id: productId,
          rating,
          content,
          reviewer_name: reviewerName,
          reviewer_email: reviewerEmail,
          variant_label: variantLabel,
          user_id: loggedUserId || 0,
        }),
        signal: AbortSignal.timeout(10000),
      });
    }

    const rawText = await wpRes.text();
    let wpData: any;
    try {
      wpData = JSON.parse(rawText);
    } catch {
      throw new Error(`WordPress returned non-JSON (${wpRes.status}): ${rawText.slice(0, 120)}`);
    }

    return new Response(JSON.stringify(wpData), {
      status: wpRes.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        success: false,
        message: err?.name === 'TimeoutError'
          ? 'Request timed out while connecting to server. Please try again.'
          : (err?.message || 'Review submission failed'),
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
};