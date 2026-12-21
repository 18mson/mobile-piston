import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_WORLD_DEBUG:
      process.env.NODE_ENV === 'development' && process.env.VITE_WORLD_DEBUG === '1' ? '1' : '0',
    NEXT_PUBLIC_WORLD_PROFILE: process.env.NEXT_PUBLIC_WORLD_PROFILE ?? process.env.WORLD_PROFILE ?? '',
  },
};

export default nextConfig;
