import pkg from "../package.json" with { type: "json" };

export const VERSION: string = pkg.version;
export const USER_AGENT = `finanzbear/${VERSION} (+https://app.finanzbear.de)`;
