// Sign-in with Clerk. Set CLERK_JWT_ISSUER_DOMAIN in the Convex dashboard
// (Clerk dashboard → JWT templates → "convex" → Issuer).
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN,
      applicationID: "convex",
    },
  ],
};
