import { defineAuthIssuerAdminRoutes, defineAuthIssuerRoutes } from "@y-core/forge/auth/issuer";
import { defineAccountRoutes, defineAdminRoutes, defineAuthRoutes } from "@y-core/forge/auth/web";

/** The sign-in, factor-step and enrollment routes the auth host mounts under `/auth`. */
export const authMap = defineAuthRoutes("/auth");
/** The signed-in user's factor, recovery-code, email and session routes under `/account`. */
export const accountMap = defineAccountRoutes("/account");
/** The admin user-management routes under `/admin`. */
export const adminMap = defineAdminRoutes("/admin");
/** The code+PKCE `/authorize` and `/signout` routes relying apps send people to. */
export const issuerMap = defineAuthIssuerRoutes("/");
/** The admin client and grant routes under `/admin`. */
export const issuerAdminMap = defineAuthIssuerAdminRoutes("/admin");
export const APPROVAL_PATH = "/auth/approve";
