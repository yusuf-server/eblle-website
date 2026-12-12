import type { APIRoute } from 'astro';
import { getEnv } from '../lib/env';

export const prerender = false;

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stripHtml(html: string): string {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export const GET: APIRoute = async ({ locals }) => {
  const env = getEnv(locals);
  const wcBase = (env.WC_STORE_URL || 'https://api.ebbellejewelry.com').replace(/\/$/, '');
  const wcAuth = btoa(`${env.WC_CONSUMER_KEY}:${env.WC_CONSUMER_SECRET}`);

  let allProducts: any[] = [];
  for (let page = 1; page <= 15; page++) {
    const res = await fetch(
      `${wcBase}/wp-json/wc/v3/products?status=publish&per_page=100&page=${page}`,
      { headers: { Authorization: `Basic ${wcAuth}` } }
    );
    if (!res.ok) break;
    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    allProducts = allProducts.concat(batch);
    if (batch.length < 100) break;
  }

  const itemsXml = allProducts
    .filter((p) => p.slug && parseFloat(p.price || p.regular_price || '0') > 0)
    .map((p) => {
      const id = escapeXml(p.sku || String(p.id));
      const title = escapeXml(String(p.name || '').slice(0, 150));
      const desc = escapeXml((stripHtml(p.short_description || p.description || p.name)).slice(0, 4800));
      const link = `https://ebbellejewelry.com/product/${encodeURIComponent(p.slug)}`;
      const mainImg = escapeXml(p.images?.[0]?.src || '');
      const extraImgs = (p.images || [])
        .slice(1, 6)
        .map((img: any) => `<g:additional_image_link>${escapeXml(img.src)}</g:additional_image_link>`)
        .join('');

      const regPrice = parseFloat(p.regular_price || p.price || '0').toFixed(2);
      const salePrice = parseFloat(p.sale_price || '0');
      const hasSale = salePrice > 0 && salePrice < parseFloat(regPrice);
      const availability = p.stock_status === 'instock' ? 'in_stock' : 'out_of_stock';

      return `
<item>
  <g:id>${id}</g:id>
  <g:title>${title}</g:title>
  <g:description>${desc}</g:description>
  <g:link>${link}</g:link>
  ${mainImg ? `<g:image_link>${mainImg}</g:image_link>` : ''}
  ${extraImgs}
  <g:availability>${availability}</g:availability>
  <g:price>${regPrice} USD</g:price>
  ${hasSale ? `<g:sale_price>${salePrice.toFixed(2)} USD</g:sale_price>` : ''}
  <g:brand>E.B.belle</g:brand>
  <g:condition>new</g:condition>
  <g:gender>female</g:gender>
  <g:age_group>adult</g:age_group>
  <g:google_product_category>Apparel &amp; Accessories &gt; Jewelry</g:google_product_category>
  <g:identifier_exists>no</g:identifier_exists>
</item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>E.B.belle Product Feed</title>
<link>https://ebbellejewelry.com</link>
<description>E.B.belle Waterproof Stainless Steel Jewelry Feed</description>
${itemsXml}
</channel>
</rss>`;

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=1800, s-maxage=3600',
    },
  });
};