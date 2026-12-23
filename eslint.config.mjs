import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  { ignores: [".next/**", "node_modules/**", "src/generated/**", "data/**", "next-env.d.ts"] },
  ...nextVitals,
  ...nextTs,
  // Signing in or out reloads the page on purpose, so no cached data survives a user change.
  { rules: { "@next/next/no-location-assign-relative-destination": "off" } },
];
export default config;
