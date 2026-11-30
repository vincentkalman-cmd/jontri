import { MetadataRoute } from "next";

// Private areas no crawler should index.
const PRIVATE = ["/api/", "/dashboard/", "/sign-in/", "/onboarding/"];

// AI and answer-engine crawlers we explicitly welcome. A crawler that matches
// its own group ignores the "*" group, so each one repeats the same private
// paths.
const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: ["/"], disallow: PRIVATE },
      ...AI_CRAWLERS.map((userAgent) => ({ userAgent, allow: ["/"], disallow: PRIVATE })),
    ],
    sitemap: ["https://jontri.com/sitemap.xml"],
  };
}
