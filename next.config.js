const { initOpenNextCloudflareForDev } = require("@opennextjs/cloudflare");

if (process.env.NODE_ENV === "development") {
  initOpenNextCloudflareForDev();
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  trailingSlash: false,
  poweredByHeader: false,
  compress: true,

  // Match native dynamic routes before trying public API aliases.
  async rewrites() {
    return {
      fallback: [
        {
          source: "/:path*",
          destination: "/api/:path*",
        },
      ],
    };
  },

  // Redirect /api to root
  async redirects() {
    return [
      {
        source: "/api",
        destination: "/",
        permanent: true,
      },
      {
        // OpenNext matches the generated regex without case-insensitive flags.
        source: "/:legacy([sS][oO][cC][iI][aA][lL][gG][rR][aA][pP][hH])/:path*",
        destination: "/social/:path*",
        permanent: true,
      },
      {
        source: "/api/social/:path*",
        destination: "/social/:path*",
        permanent: true,
      },
    ];
  },

  // Set CORS and security headers for all routes
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Access-Control-Allow-Credentials", value: "true" },
          { key: "Access-Control-Allow-Origin", value: "*" },
          {
            key: "Access-Control-Allow-Methods",
            value: "GET, POST, OPTIONS, HEAD",
          },
          {
            key: "Access-Control-Allow-Headers",
            value: "Content-Type, X-Api-Key",
          },
          {
            key: "Access-Control-Expose-Headers",
            value: "Retry-After, X-Request-Platform, X-Quota-Remaining",
          },
        ],
      },
      {
        source: "/profile/:path*",
        headers: [
          {
            key: "Link",
            value: '</llms.txt>; rel="describedby"; type="text/plain"',
          },
        ],
      },
    ];
  },

  // Disable image optimization for static export compatibility
  images: {
    unoptimized: true,
  },

  webpack: (config) => {
    config.externals.push("pino-pretty", "lokijs", "encoding");
    return config;
  },
};

module.exports = nextConfig;
