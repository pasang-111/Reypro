/** @type {import("next").NextConfig} */
const nextConfig = {
  // Dev-only: let any dev-tunnel hostname load /_next/* and HMR
  allowedDevOrigins: ["*.devtunnels.ms"],
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**" },
      { protocol: "http", hostname: "**" },
    ],
  },
};

export default nextConfig;
