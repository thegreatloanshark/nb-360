// Sign-in with Clerk. Set CLERK_JWT_ISSUER_DOMAIN in the Convex deployment to the Clerk app's
// Frontend API URL. The Clerk session token carries aud "convex", email and name (custom session claims).
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN,
      applicationID: "convex",
    },
  ],
};
