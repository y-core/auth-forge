import { defineAuthIssuerAdminRoutes, defineAuthIssuerRoutes } from "@y-core/forge/auth/issuer";
import { defineAccountRoutes, defineAdminRoutes, defineAuthRoutes } from "@y-core/forge/auth/web";

export const authMap = defineAuthRoutes("/auth");
export const accountMap = defineAccountRoutes("/account");
export const adminMap = defineAdminRoutes("/admin");
/** `/authorize` and `/signout`, where relying apps send people. */
export const issuerMap = defineAuthIssuerRoutes("/");
export const issuerAdminMap = defineAuthIssuerAdminRoutes("/admin");
export const APPROVAL_PATH = "/auth/approve";
