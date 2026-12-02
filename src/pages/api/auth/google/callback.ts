import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';

export const prerender = false;

export const GET: APIRoute = async ({ request, cookies, locals }) => {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const stateParam = url.searchParams.get('state');
  const errorParam = url.searchParams.get('error');

  let redirectAfter = '/';
  let expectedNonce = '';

  if (stateParam) {
    try {
      const parsed = JSON.parse(decodeURIComponent(atob(stateParam)));
      expectedNonce = parsed.nonce || '';
      if (parsed.redirect && parsed.redirect.startsWith('/') && !parsed.redirect.startsWith('//')) {
        redirectAfter = parsed.redirect;
      }
    } catch {}
  }

  const savedNonce = cookies.get('eb_google_oauth_state')?.value || '';
  cookies.delete('eb_google_oauth_state', { path: '/' });

  if (errorParam || !code || !expectedNonce || expectedNonce !== savedNonce) {
    const failUrl = new URL(redirectAfter, url.origin);
    failUrl.searchParams.set('auth_error', errorParam === 'access_denied' ? 'cancelled' : 'google_failed');
    return Response.redirect(failUrl.toString(), 302);
  }

  try {
    const env = getEnv(locals);
    const clientId = env.GOOGLE_CLIENT_ID;
    const clientSecret = env.GOOGLE_CLIENT_SECRET;
    const callbackUri = `${url.origin}/api/auth/google/callback`;

    if (!clientId || !clientSecret || !env.WC_STORE_URL || !env.WC_CONSUMER_KEY || !env.WC_CONSUMER_SECRET) {
      throw new Error('Missing OAuth or WooCommerce server configuration');
    }

    // 1. 用授权码换取 Google access_token
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: callbackUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      throw new Error(`Google token exchange failed: ${await tokenRes.text()}`);
    }

    const tokenData = await tokenRes.json();

    // 2. 拉取 Google 用户信息
    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    if (!profileRes.ok) {
      throw new Error('Failed to fetch Google user profile');
    }

    const profile = await profileRes.json();
    const email = String(profile.email || '').trim().toLowerCase();
    if (!email || !profile.email_verified) {
      throw new Error('Google account email is not verified');
    }

    const firstName = String(profile.given_name || email.split('@')[0] || 'Member').trim();
    const lastName = String(profile.family_name || '').trim();
    const googleSub = String(profile.sub || '');

    // 3. 查询 WooCommerce 是否已有该邮箱账号；无则自动创建客户
    const wcAuth = btoa(`${env.WC_CONSUMER_KEY}:${env.WC_CONSUMER_SECRET}`);
    const wcBase = env.WC_STORE_URL.replace(/\/$/, '');

    let wcCustomer: any = null;

    const searchRes = await fetch(
      `${wcBase}/wp-json/wc/v3/customers?email=${encodeURIComponent(email)}&role=all`,
      { headers: { Authorization: `Basic ${wcAuth}` } }
    );

    if (searchRes.ok) {
      const list = await searchRes.json();
      if (Array.isArray(list) && list.length > 0) {
        wcCustomer = list[0];
      }
    }

    if (!wcCustomer) {
      const randomPassword = `${crypto.randomUUID()}Aa1!`;
      const createRes = await fetch(`${wcBase}/wp-json/wc/v3/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${wcAuth}`,
        },
        body: JSON.stringify({
          email,
          first_name: firstName,
          last_name: lastName,
          username: email,
          password: randomPassword,
          billing: {
            first_name: firstName,
            last_name: lastName,
            email,
          },
          shipping: {
            first_name: firstName,
            last_name: lastName,
          },
          meta_data: [
            { key: '_eb_auth_provider', value: 'google' },
            { key: '_eb_google_sub', value: googleSub },
          ],
        }),
      });

      if (!createRes.ok) {
        throw new Error(`WooCommerce customer creation failed: ${await createRes.text()}`);
      }
      wcCustomer = await createRes.json();
    } else {
      await fetch(`${wcBase}/wp-json/wc/v3/customers/${wcCustomer.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${wcAuth}`,
        },
        body: JSON.stringify({
          meta_data: [{ key: '_eb_google_sub', value: googleSub }],
        }),
      }).catch(() => {});
    }

    // 4. 写入与 register.ts / login.ts 完全一致的 3 个登录 Cookie
    const sessionToken = btoa(`${wcCustomer.id}:${Date.now()}:${Math.random().toString(36)}`);
    const cookieOptions = {
      httpOnly: true,
      secure: url.protocol === 'https:',
      sameSite: 'lax' as const,
      path: '/',
      maxAge: 60 * 60 * 24 * 30, // 30 天
    };

    cookies.set('session_token', sessionToken, cookieOptions);
    cookies.set('user_id', String(wcCustomer.id), cookieOptions);
    cookies.set('user_email', wcCustomer.email || email, cookieOptions);

    // 5. 构造与 login.ts / register.ts 完全一致的 user 对象写入 localStorage
    const resolvedFirst = wcCustomer.first_name || firstName;
    const resolvedLast = wcCustomer.last_name || lastName;
    const userObj = {
      id: wcCustomer.id,
      email: wcCustomer.email || email,
      firstName: resolvedFirst,
      lastName: resolvedLast,
      displayName: `${resolvedFirst} ${resolvedLast}`.trim() || email.split('@')[0],
    };

    const safeUserJson = JSON.stringify(userObj).replace(/</g, '\\u003c');
    const safeRedirectJson = JSON.stringify(redirectAfter).replace(/</g, '\\u003c');

    return new Response(
      `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Signing in...</title></head>
<body>
<script>
  try {
    var user = ${safeUserJson};
    localStorage.setItem('user', JSON.stringify(user));
    window.dispatchEvent(new CustomEvent('userLoggedIn', { detail: user }));
  } catch (e) {}
  window.location.replace(${safeRedirectJson});
</script>
</body>
</html>`,
      {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }
    );
  } catch (err) {
    console.error('❌ Google OAuth Callback Error:', err);
    const failUrl = new URL(redirectAfter, url.origin);
    failUrl.searchParams.set('auth_error', 'google_failed');
    return Response.redirect(failUrl.toString(), 302);
  }
};