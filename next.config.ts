import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_XI_REVIEW: process.env.VERCEL_ENV === "preview" || process.env.XI_LOCAL_REVIEW === "1" ? "1" : "0" },
  reactStrictMode: true,
};

export default nextConfig;
