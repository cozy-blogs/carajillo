import { app } from "../../backend/api";
import serverless from "serverless-http";
import type { Request } from "express";
import type { HandlerEvent } from "@netlify/functions";

export const handler = serverless(app, {
  // Netlify events lack the address field that serverless-http copies to `req.ip`,
  // and that empty property hides the one Express would work out.
  request: (req: Request, event: HandlerEvent) => {
    Object.defineProperty(req, "ip", { value: event.headers["x-nf-client-connection-ip"], writable: true });
  },
});
