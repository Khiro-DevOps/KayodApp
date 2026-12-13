import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), geolocation=(self), payment=()",
  },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https://*.supabase.co https://*.tile.openstreetmap.org https://unpkg.com",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://nominatim.openstreetmap.org",
      "media-src 'self' blob:",
      "frame-src 'self' blob: data: https://*.supabase.co",
      "frame-ancestors 'self'",
      "object-src 'self' blob: data: https://*.supabase.co",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  experimental: {
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
  async redirects() {
    return [
      { source: "/applications", destination: "/applicant/applications", permanent: false },
      { source: "/resume", destination: "/applicant/resume", permanent: false },
      { source: "/resume/create", destination: "/applicant/resume/create", permanent: false },
      { source: "/profile", destination: "/applicant/profile", permanent: false },
      { source: "/notifications", destination: "/applicant/notifications", permanent: false },
      { source: "/offer-signing", destination: "/applicant/offer-signing", permanent: false },
      { source: "/interviews/thank-you", destination: "/applicant/interviews/thank-you", permanent: false },
      { source: "/interviews", destination: "/applicant/interviews", permanent: false },
      { source: "/leaves", destination: "/employee/leaves", permanent: false },
      { source: "/leaves/new", destination: "/employee/leaves/new", permanent: false },
      { source: "/schedules", destination: "/employee/schedule", permanent: false },
      { source: "/employee/home", destination: "/employee/dashboard", permanent: false },
    ];
  },
};

export default nextConfig;