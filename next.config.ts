import type { NextConfig } from "next";

const config: NextConfig = {
  // The engine reads the precomputed index (embeddings + metadata) from disk at
  // cold start; make sure the files ship with the serverless functions.
  outputFileTracingIncludes: { "/api/**": ["./data/index/**"] },
  images: { unoptimized: true },
};

export default config;
