import type { NextConfig } from "next";

// Derive upload host from NEXT_PUBLIC_API_URL automatically
const derivedUploadPattern = (() => {
  const api = process.env.NEXT_PUBLIC_API_URL;
  if (!api) return null;
  try {
    const url = new URL(api.endsWith('/graphql') ? api.slice(0, -'/graphql'.length) : api);
    return {
      protocol: (url.protocol.replace(':', '') as 'http' | 'https'),
      hostname: url.hostname,
      port: url.port || undefined,
      pathname: '/uploads/**' as const,
    };
  } catch {
    return null;
  }
})();

const nextConfig: NextConfig = {
  // 构建期严格 ESLint（不忽略），确保质量门禁
  allowedDevOrigins: ['local-origin.dev', '*.local-origin.dev'],
  devIndicators: false,
  images: {
    remotePatterns: [
      // 开发默认
      { protocol: 'http', hostname: 'localhost', port: '4000', pathname: '/uploads/**' },
      { protocol: 'http', hostname: '127.0.0.1', port: '4000', pathname: '/uploads/**' },
      // 可添加生产域（示例）
      ...(process.env.NEXT_PUBLIC_UPLOADS_HOST
        ? [{ protocol: (process.env.NEXT_PUBLIC_UPLOADS_PROTO || 'https') as 'http' | 'https', hostname: process.env.NEXT_PUBLIC_UPLOADS_HOST as string, port: (process.env.NEXT_PUBLIC_UPLOADS_PORT || undefined) as string | undefined, pathname: '/uploads/**' }]
        : []),
      // 从 NEXT_PUBLIC_API_URL 自动推导（若提供）
      ...(derivedUploadPattern ? [derivedUploadPattern] : []),
    ],
  },
};

export default nextConfig;
