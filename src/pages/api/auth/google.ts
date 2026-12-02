import type { APIRoute } from 'astro';
import { getEnv } from '../../../lib/env';

export const prerender = false;

export const GET: APIRoute = async ({ request, cookies, redirect, locals }) => {
  const env = getEnv(locals);
  const clientId = env.GOOGLE_CLIENT_ID;

  if (!clientId) {
    return new Response('Missing GOOGLE_CLIENT_ID configuration', { status: 500 });
  }

  const url = new URL(request.url);
  const redirectPath = url.searchParams.get('redirect') || '/';
  const safeRedirect = redirectPath.startsWith('/') && !redirectPath.startsWith('//') ? redirectPath : '/';

  const nonce = crypto.randomUUID();
  const statePayload = JSON.stringify({ nonce, redirect: safeRedirect });
  const state = btoa(encodeURIComponent(statePayload));

  cookies.set('eb_google_oauth_state', nonce, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: url.protocol === 'https:',
    maxAge: 600,
  });

  const callbackUri = `${url.origin}/api/auth/google/callback`;

  const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  googleAuthUrl.searchParams.set('client_id', clientId);
  googleAuthUrl.searchParams.set('redirect_uri', callbackUri);
  googleAuthUrl.searchParams.set('response_type', 'code');
  googleAuthUrl.searchParams.set('scope', 'openid email profile');
  googleAuthUrl.searchParams.set('state', state);
  googleAuthUrl.searchParams.set('prompt', 'select_account');

  return redirect(googleAuthUrl.toString(), 302);
};