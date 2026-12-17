import type { Config } from "./config";

/** Cross-origin API access only for configured origins (CORS_ORIGINS); the native app sends no Origin. */
export const isAllowedOrigin = (config: Config, origin: string) => config.corsOrigins.includes(origin);
