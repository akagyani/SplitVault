import path from "node:path";

import type { NextConfig } from "next";
import { assertDemoOnlyConfiguration } from "./src/lib/demoMode";

assertDemoOnlyConfiguration(process.env);

const nextConfig: NextConfig = {
  // Pin the project root to this folder. Without it, Next.js can pick up a stray package-lock.json
  // in a parent directory (for example your home folder) and resolve modules from the wrong place.
  turbopack: { root: path.resolve(__dirname) },
};

export default nextConfig;
