import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    poweredByHeader: false,
    // Self-contained server for the Docker image (spec 006): only the files the app actually imports.
    output: "standalone",
    // Lets E2E builds use their own folder, so `next build` never corrupts a running `next dev`.
    distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
