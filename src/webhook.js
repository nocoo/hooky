import { buildRequestBody, buildRequestUrl } from "./params.js";
import { resolveTemplate } from "./template.js";
import {
  discardBody,
  readReceipt,
  validateResponseConfig,
  applyResponseFields,
} from "./response.js";

/** HTTP methods that carry params in URL query string instead of body */
const QUERY_METHODS = new Set(["GET", "DELETE"]);
const METHODS = new Set(["GET", "DELETE", "POST", "PUT", "PATCH"]);
export const REQUEST_TIMEOUT = 20000;
const FORBIDDEN_HEADERS = new Set([
  "accept-charset",
  "accept-encoding",
  "access-control-request-headers",
  "access-control-request-method",
  "connection",
  "content-length",
  "cookie",
  "cookie2",
  "date",
  "dnt",
  "expect",
  "host",
  "keep-alive",
  "origin",
  "permissions-policy",
  "referer",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "user-agent",
  "via",
]);

/** Authentication stays with its template. Browser-managed headers cannot be overridden. */
export function buildHeaders(rows = [], context = {}) {
  let headers = { "Content-Type": "application/json" };
  const seen = new Set();
  for (const { key, value } of rows) {
    if (!key.trim() && !value) continue;
    const name = key.trim().toLowerCase();
    if (name === "content-type" || FORBIDDEN_HEADERS.has(name) || /^(sec-|proxy-)/.test(name))
      throw new Error("managedHeader");
    if (seen.has(name)) throw new Error("duplicateHeader");
    const resolved = resolveTemplate(value, context);
    if (
      ["x-http-method", "x-http-method-override", "x-method-override"].includes(name) &&
      /\b(CONNECT|TRACE|TRACK)\b/i.test(resolved)
    )
      throw new Error("managedHeader");
    try {
      // Headers validates HTTP token names, line breaks and ByteString values.
      const validated = new Headers([[name, resolved]]);
      headers = { ...headers, [name]: validated.get(name) };
    } catch {
      throw new Error("invalidHeader");
    }
    seen.add(name);
  }
  return headers;
}

/** Check whether a URL uses non-loopback plain HTTP. */
export function isInsecureHttpUrl(url) {
  const endpoint = URL.parse(url);
  if (!endpoint || endpoint.protocol !== "http:") return false;
  const host = endpoint.hostname.toLowerCase();
  return host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]" && host !== "::1";
}

function buildPreparedWebhook(config, context, alreadyResolved = false, serializeBody = true) {
  const { url, method, params } = config;
  const endpoint = URL.parse(url);
  if (
    !endpoint ||
    !["http:", "https:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password
  ) {
    throw new Error("invalidEndpoint");
  }
  if (!METHODS.has(method)) throw new Error("invalidMethod");
  validateResponseConfig(config.response);

  const options = { method, headers: buildHeaders(config.headers, context) };
  // Custom headers can contain secrets under any name. Do not forward them on redirects.
  if (Object.keys(options.headers).length > 1) options.redirect = "error";
  let bodyObject;
  if (!QUERY_METHODS.has(method)) {
    bodyObject = buildRequestBody(params, context, alreadyResolved);
    if (serializeBody) options.body = JSON.stringify(bodyObject);
  }
  // URL fragments never reach the receiver and must not affect duplicate identity.
  return {
    url: buildRequestUrl(url, params, context, method, alreadyResolved).split("#")[0],
    options,
    bodyObject,
  };
}

/** Prepare once so the send guard compares exactly what will be sent. */
export function prepareWebhook(config, context, alreadyResolved = false) {
  const { url, options } = buildPreparedWebhook(config, context, alreadyResolved, true);
  return { url, options };
}

/** Preview requests with all custom header values redacted, including nonstandard API keys. */
export function previewRequest(config, context, alreadyResolved = false) {
  const { url, options, bodyObject } = buildPreparedWebhook(
    config,
    context,
    alreadyResolved,
    false,
  );
  const lines = [`${options.method} ${url}`];
  for (const [name, value] of Object.entries(options.headers)) {
    lines.push(`${name}: ${name === "Content-Type" ? value : "••••"}`);
  }
  if (bodyObject !== undefined) lines.push("", JSON.stringify(bodyObject, null, 2));
  return lines.join("\n");
}

/** A lost response cannot tell us whether the receiver committed the write. */
export async function executeRequest(request, responseConfig = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  try {
    const response = await fetch(request.url, { ...request.options, signal: controller.signal });
    clearTimeout(timer); // Receipt reading has its own deadline once HTTP headers arrive.
    const result = {
      ok: response.ok,
      status: response.status,
      state: response.ok ? "success" : "failed",
    };
    if (responseConfig.enabled === true) {
      result.receipt = await readReceipt(response).catch(() => ({ note: "responseUnavailable" }));
      applyResponseFields(result, responseConfig);
    } else discardBody(response.body);
    return result;
  } catch {
    return { ok: false, state: "unknown", error: "requestUnconfirmed" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Execute a webhook request.
 *
 * @param {object} config - Webhook configuration
 * @param {string} config.url - The webhook URL
 * @param {string} config.method - HTTP method (GET/POST/PUT/PATCH/DELETE)
 * @param {Array<{key: string, value: string, resolve?: boolean}>} config.params - Key-value params
 * @param {Array<{key: string, value: string}>} [config.headers] - Custom headers
 * @param {object} [config.response] - Response receipt configuration
 * @param {object} context - Template variable context
 * @param {boolean} [alreadyResolved]
 * @returns {Promise<{ok: boolean, status?: number, state?: string, error?: string, receipt?: object}>}
 */
export async function executeWebhook(config, context, alreadyResolved = false) {
  try {
    return await executeRequest(prepareWebhook(config, context, alreadyResolved), config.response);
  } catch (err) {
    return { ok: false, state: "failed", error: err.message };
  }
}
