import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The app is fully user-specific (RLS, realtime), so we render dynamically and skip Cache Components.
  // Screens are thin shells: each one fetches its own data in the browser and keeps it live. So the shell a
  // menu click needs can be reused for a few minutes instead of being asked from the server on every click.
  experimental: { staleTimes: { dynamic: 300, static: 600 } },
  turbopack: {
    root: path.join(__dirname, ".."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
