// Must be the full instance: auth.ts signs custom HS256 tokens the default decoder rejects.
import { auth } from "@/auth";
import { NextResponse } from "next/server";

// Set BYPASS_AUTH=true in .env.local to skip authentication during local development.
// Never set this in production — it opens every route to unauthenticated access.
const BYPASS_AUTH = process.env.BYPASS_AUTH === "true";

export default auth((req) => {
  const { nextUrl, auth: session } = req;
  const { pathname } = nextUrl;

  // Always allow NextAuth API routes
  if (pathname.startsWith("/api/auth")) return NextResponse.next();

  // Redirect legacy sign-in page to the home page (auth modal is there now)
  if (pathname === "/sign-in") {
    return NextResponse.redirect(new URL("/", nextUrl));
  }

  // Home page and docs are public
  if (pathname === "/" || pathname.startsWith("/docs")) return NextResponse.next();

  // All other routes (/dashboard, /setup, etc.) require a session
  if (!BYPASS_AUTH && !session) {
    const loginUrl = new URL("/", nextUrl);
    loginUrl.searchParams.set("auth", "signin");
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
