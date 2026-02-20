import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import GitHub from "next-auth/providers/github";
import ZitadelProvider from "next-auth/providers/zitadel";

/**
 * NextAuth v5 configuration.
 *
 * Phase 1: Providers are configured but auth is not required.
 *          SSO login is available but optional.
 * Phase 3: Add OIDC/SAML provider, enforce auth for large files,
 *          connect userId to file records in Redis.
 */
export const { handlers, signIn, signOut, auth } = NextAuth({
  trustHost: true,
  providers: [
    // Google OAuth — enable by setting AUTH_GOOGLE_ID + AUTH_GOOGLE_SECRET
    ...(process.env.AUTH_GOOGLE_ID
      ? [
          Google({
            clientId: process.env.AUTH_GOOGLE_ID,
            clientSecret: process.env.AUTH_GOOGLE_SECRET!,
          }),
        ]
      : []),

    // GitHub OAuth — enable by setting AUTH_GITHUB_ID + AUTH_GITHUB_SECRET
    ...(process.env.AUTH_GITHUB_ID
      ? [
          GitHub({
            clientId: process.env.AUTH_GITHUB_ID,
            clientSecret: process.env.AUTH_GITHUB_SECRET!,
          }),
        ]
      : []),

    ...(process.env.AUTH_OIDC_CLIENT_ID
      ? [
          ZitadelProvider({
            issuer: process.env.AUTH_OIDC_ISSUER,
            clientId: process.env.AUTH_OIDC_CLIENT_ID,
            clientSecret: process.env.AUTH_OIDC_CLIENT_SECRET!,
          }),
        ]
      : []),      

    // Generic OIDC (Keycloak, Okta, Azure AD, etc.)
    // Uncomment and configure for Phase 3 enterprise SSO
    // ...(process.env.AUTH_OIDC_ISSUER ? [
    //   {
    //     id: "oidc",
    //     name: process.env.AUTH_OIDC_NAME ?? "SSO",
    //     type: "oidc" as const,
    //     issuer: process.env.AUTH_OIDC_ISSUER,
    //     clientId: process.env.AUTH_OIDC_CLIENT_ID,
    //     clientSecret: process.env.AUTH_OIDC_CLIENT_SECRET,
    //   }
    // ] : []),
  ],

  callbacks: {
    // Attach user ID to session so API routes can access it
    session({ session, token }) {
      if (token.sub) {
        session.user.id = token.sub;
      }
      return session;
    },
  },

  pages: {
    signIn: "/auth/signin",
    error: "/auth/error",
  },
});
