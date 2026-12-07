export const SIGN_IN_ROUTE = '/admin/sign-in';

function decoded(pathname: string): string {
  try {
    return decodeURIComponent(pathname).toLowerCase();
  } catch {
    return pathname.toLowerCase();
  }
}

export function inAdmin(routeId: string | null, pathname: string): boolean {
  const byRoute = routeId !== null && (routeId === '/admin' || routeId.startsWith('/admin/'));
  const path = decoded(pathname);
  return byRoute || path === '/admin' || path.startsWith('/admin/');
}

export function needsOwner(routeId: string | null, pathname: string): boolean {
  return inAdmin(routeId, pathname) && routeId !== SIGN_IN_ROUTE;
}

export function sendToSignIn(request: Request, isDataRequest: boolean): Response {
  const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
  if (request.headers.get('x-sveltekit-action') === 'true') return Response.json({ type: 'redirect', status: 303, location: SIGN_IN_ROUTE }, { headers });
  if (isDataRequest) return Response.json({ type: 'redirect', location: SIGN_IN_ROUTE }, { headers });
  return new Response(null, { status: 303, headers: { Location: SIGN_IN_ROUTE, ...headers } });
}
