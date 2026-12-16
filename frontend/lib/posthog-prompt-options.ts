export const promptVersionOptions =
    process.env.NEXT_PUBLIC_BETA_ENVIRONMENT === "true"
        ? {}
        : { label: "production" };
