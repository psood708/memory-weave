/**
 * Edge-compatible Auth.js config — no Node.js-only imports.
 * Used by middleware (Edge runtime) and re-used by the full auth.ts.
 *
 * The full NextAuth() instance (with JWT encode/decode and callbacks)
 * lives in auth.ts; this file only carries what the middleware needs:
 * the secret and the list of providers so Auth.js can verify sessions.
 */
import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import GitHub from "next-auth/providers/github";

export const authConfig: NextAuthConfig = {
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
    GitHub({
      clientId: process.env.GITHUB_CLIENT_ID!,
      clientSecret: process.env.GITHUB_CLIENT_SECRET!,
    }),
  ],
  secret: process.env.AUTH_SECRET,
  pages: {
    signIn: "/",
  },
  callbacks: {
    // Lightweight session check used by middleware — no DB / crypto calls.
    authorized({ auth }) {
      return !!auth;
    },
  },
};
