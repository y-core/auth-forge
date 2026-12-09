import { get, post, route } from "@y-core/forge/router";

export const routes = route({
  health: get("/api/health"),
  healthDeep: get("/api/health/deep"),
  emailChangeConfirm: get("/auth/email-change/confirm"),
  emailChangeConfirmSubmit: post("/auth/email-change/confirm"),
});
