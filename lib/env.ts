// Centralized environment helpers for frontend

export function getGraphqlUrl(): string {
  // Single source of truth for GraphQL endpoint
  return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/graphql';
}

export function getApiOrigin(): string {
  // Derive REST/uploads origin from GraphQL URL
  const gql = getGraphqlUrl();
  try {
    if (gql.endsWith('/graphql')) return gql.slice(0, -'/graphql'.length);
    // If it's a full URL without /graphql, use its origin
    const u = new URL(gql);
    return `${u.protocol}//${u.host}`;
  } catch {
    return 'http://localhost:4000';
  }
}

export function getWsUrl(): string {
  return process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:4000';
}

export function normalizeImageUrl(url?: string | null): string {
  if (!url) return '';
  const u = url.trim();
  if (!u) return '';
  if (/^(data:|https?:)/i.test(u)) return u;
  const origin = getApiOrigin();
  // Only prefix API origin for backend uploads
  if (/^\/uploads\//i.test(u)) return `${origin}${u}`;
  // Keep other absolute-root paths as-is to allow Next public assets like /file.svg
  if (u.startsWith('/')) return u;
  // Handle bare or relative paths as uploads by default (e.g., "item.png" -> /uploads/item.png)
  if (/^uploads\//i.test(u)) return `${origin}/${u}`;
  // If no scheme and no leading slash, assume uploads root on API origin
  return `${origin}/uploads/${u.replace(/^(\.\/)+/, '')}`;
}
