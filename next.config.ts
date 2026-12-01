import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Chroma loads optional embedding providers dynamically; let Node resolve them.
  serverExternalPackages: ['chromadb'],
};

export default nextConfig;
