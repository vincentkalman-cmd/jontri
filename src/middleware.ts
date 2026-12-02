import { NextRequest, NextResponse } from "next/server";
import { routeFor } from "@/lib/site-domains";

function base64urlDecode(str: string): Uint8Array {
  const base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(base64 + padding);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64urlEncode(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function verifyJwt(token: string, secret: string): Promise<boolean> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const [header, body, sig] = parts;

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(`${header}.${body}`)
    );

    const expectedSig = base64urlEncode(signature);
    if (sig !== expectedSig) return false;

    const payload = JSON.parse(
      new TextDecoder().decode(base64urlDecode(body))
    );
    if (payload.exp && Date.now() / 1000 > payload.exp) return false;
    return true;
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Client websites: any non-Jontri host is served from /site-host/<host>/... (never reachable on jontri.com).
  const appHost = process.env.NEXT_PUBLIC_SITE_URL ? new URL(process.env.NEXT_PUBLIC_SITE_URL).host : undefined;
  const route = routeFor(request.headers.get("host"), pathname, appHost);
  if (route.kind === "block") return new NextResponse("Not found", { status: 404, headers: { "X-Robots-Tag": "noindex" } });
  if (route.kind === "site") {
    const url = request.nextUrl.clone();
    url.pathname = route.rewrite;
    return NextResponse.rewrite(url);
  }

  const protectedPaths = ["/dashboard", "/api/clients", "/api/voice-agent", "/api/ai-seo", "/api/outreach", "/api/leads", "/api/review", "/api/dashboard"];
  const isProtected = protectedPaths.some((p) => pathname.startsWith(p));

  if (!isProtected) return NextResponse.next();

  const secret = process.env.JWT_SECRET || process.env.ADMIN_PASSWORD;
  const session = request.cookies.get("jontri_session");

  if (!session?.value || !secret || !(await verifyJwt(session.value, secret))) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const signInUrl = new URL("/sign-in?owner", request.url);
    return NextResponse.redirect(signInUrl);
  }

  return NextResponse.next();
}

export const config = {
  // Every path (client websites can be on any host); owner auth still applies only to protectedPaths.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
