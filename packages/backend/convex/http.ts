import { httpRouter } from "convex/server";
import { registerMcpRoutes } from "./mcp/http";
import { registerOAuthRoutes } from "./mcp/oauthHttp";

const router = httpRouter();
registerOAuthRoutes(router);
registerMcpRoutes(router);
export default router;
