
import express, { Router } from "express";

// middleware
import cors from "cors";
import morgan from "morgan";
import { middleware as errorMiddleware, HttpError } from "./error";
import { middleware as openApiValidator } from "express-openapi-validator";
import { openApiSpec } from "./openapi-spec";
import { authenticate } from "./jwt";
import { isSameEmail } from "./email";
import rateLimit from "express-rate-limit";

// business logic
import { subscribe, getSubscription, updateSubscription, refreshUserToken, getRootUrl } from "./subscription"
import type { UpdateSubscriptionRequest } from "./subscription";
import { Loops } from "./loops";
import { configurationEndpoint as captchaConfiguration } from "./captcha";
import { loadConfiguration } from "./config";

// utilities
import ms from "ms";

const config = loadConfiguration();
export const app = express();

// There is no need for ETag.
// API responses are non cacheable.
// Also there is no risk of "mid-air collision".
// @see https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/ETag
app.set('etag', false);

// Do not expose the tech stack
app.set('x-powered-by', false);

// Netlify applies headers from netlify.toml only to static files, not to function responses.
// This comes before all other middleware, so that errors have these headers too.
app.use((req, res, next) => {
  res.set({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  next();
});

const numberOfProxies = config.server.numberOfProxies;
// Netlify serves as proxy for the express app.
// @see https://expressjs.com/en/guide/behind-proxies.html
// @see https://express-rate-limit.mintlify.app/reference/error-codes#err-erl-permissive-trust-proxy
app.set('trust proxy', numberOfProxies);

// Workaround for Express bug where req.ip can be undefined even when req.ips is populated
// when trust proxy is set to a number. Parse X-Forwarded-For header directly.
// X-Forwarded-For format: "client_ip, proxy1_ip, proxy2_ip, ..." (leftmost is original client)
// When trusting N proxies, the client IP is the leftmost IP in the chain.
app.use((req, res, next) => {
  if (!req.ip) {
    const xForwardedFor = req.headers['x-forwarded-for'];
    if (typeof xForwardedFor === 'string') {
      const ips = xForwardedFor.split(',').map(ip => ip.trim()).filter(ip => ip);
      if (ips.length > numberOfProxies) {
        // Client IP is always the first untrusted IP, i.e. one preceding the trusted proxies.
        const clientIP = ips[ips.length - numberOfProxies - 1];
        (req as any).ip = clientIP;
        console.debug(`Client IP: ${clientIP}`);
        console.debug(`Trusted proxies: ${ips.slice(-numberOfProxies).join(', ')}`);
      }
    }
  }
  next();
});

const logFormat = config.server.environment === 'development' ? 'dev' : 'combined';
app.use(morgan(logFormat));

// Parse strings as simple key-value pairs.
app.set('query parser', 'simple');

// Configure CORS to allow cross-origin requests
// By default cross site requests are blocked.
const corsMiddleware = cors({
  origin: config.server.corsOrigin,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  exposedHeaders: ['Content-Type'],
});

const apiSpecValidator = openApiValidator({
  apiSpec: openApiSpec,
  validateRequests: true,
  validateResponses: false, // Set to true in development for response validation
  validateSecurity: false, // We handle JWT validation manually in authenticate()
});

const router = Router();

const subscribeRateLimiter = rateLimit({
  limit: 10,
  windowMs: ms('5 minutes'),
  legacyHeaders: false,
});
const authenticateRateLimiter = rateLimit({
  limit: 500,
  windowMs: ms('30 minutes'),
  legacyHeaders: false,
});

router.get("/company", async (req, res) => {
  res.json({
    success: true,
    name: config.company.name,
    address: config.company.address,
    logo: config.company.logo,
  });
});

router.post("/subscription", subscribeRateLimiter, async (req, res) => {
  const response = await subscribe(config, req);
  res.json(response);
});
router.get("/subscription", authenticateRateLimiter, async (req, res) => {
  const identity = authenticate(config.server, req);
  const response = await getSubscription(config, getRootUrl(req), identity);
  res.json(response);
});
router.put("/subscription", authenticateRateLimiter, async (req, res) => {
  const identity = authenticate(config.server, req);
  const request = req.body as UpdateSubscriptionRequest;
  if (!isSameEmail(request.email, identity.email)) {
    throw new HttpError({
      statusCode: 403,
      message: "Forbidden",
      details: "Email address from request does not match JWT."
    });
  }
  const response = await updateSubscription(config, getRootUrl(req), request, identity.mailingLists);
  res.json(response);
});
router.post("/user/refresh", authenticateRateLimiter, async (req, res) => {
  const response = await refreshUserToken(config, req);
  res.json(response);
});

// CAPTCHA settings.
// Those are prebuilt on Netlify and should not be served by function.
// This is just a backup in case the app is served outside of Netlify.
router.get("/captcha", async (req, res) => {
  res.json(captchaConfiguration(config.captcha));
});

router.get("/lists", async (req, res) => {
  const loops = new Loops(config);
  const response = await loops.getMailingLists();
  res.json(response);
});

if (config.server.environment === 'development') {
  router.get("/test/ip", async (req: express.Request, res: express.Response) => {
    res.json({
      number_of_proxies: numberOfProxies,
      ip: req.ip,
      ips: req.ips,
      url: req.originalUrl,
      protocol: req.protocol,
      hostname: req.hostname,
      baseUrl: req.baseUrl,
      path: req.path,
      query: req.query,
      params: req.params,
      headers: req.headers,
      ENV_URL: process.env.URL,
    });
  });

  const limiter = rateLimit({
    limit: 5,
    windowMs: ms('1 minutes'),
    legacyHeaders: false,
  });
  router.get("/test/rate-limit", limiter, async (req, res) => {
    const key = req.ip ?? '';
    const info = await limiter.getKey(key);
    res.json({
      key,
      totalHits: info?.totalHits,
      resetTime: info?.resetTime?.toISOString(),
    });
  });
} else {
  router.get("/test/:endpoint", async (req, res) => {
    throw new HttpError({
      statusCode: 403,
      message: "Forbidden",
      details: "Test endpoints are not allowed in production",
    });
  });
}

router.post("/honeypot", async (req, res) => {
  console.log(`Honeypot request from ${req.ips.join(', ')}: ${req.body}`);
  res.json({ success: true });
});

app.use("/api/", corsMiddleware, express.json(), apiSpecValidator, router, errorMiddleware);
