const responses = require("./responses");

const DEFAULT_BODY_LIMIT = 64 * 1024;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TEXT_LIMITS = {
  id: 160,
  email: 254,
  username: 80,
  title: 140,
  content: 300,
  comment: 300,
  bio: 600,
  location: 120,
  specialty: 120,
  categoryName: 80,
  categoryDescription: 500,
  reportReason: 160,
  reportDescription: 1200,
  sanctionDescription: 1200,
  message: 1000,
  fcmToken: 4096,
  url: 2048,
  fileName: 180,
  reviewNotes: 1200
};

const parseJsonBody = (event, options: { maxBytes?: number } = {}) => {
  const rawBody = event?.body || "{}";
  const maxBytes = options.maxBytes || DEFAULT_BODY_LIMIT;

  if (Buffer.byteLength(String(rawBody), "utf8") > maxBytes) {
    return {
      ok: false,
      response: responses.error(413, "El cuerpo de la solicitud excede el tamano permitido")
    };
  }

  try {
    const body = JSON.parse(rawBody);
    if (!body || Array.isArray(body) || typeof body !== "object") {
      return {
        ok: false,
        response: responses.error(400, "El cuerpo debe ser un objeto JSON")
      };
    }
    return { ok: true, body };
  } catch (_err) {
    return {
      ok: false,
      response: responses.error(400, "JSON invalido")
    };
  }
};

const asTrimmedString = (value) => String(value ?? "").trim();

const validateRequiredString = (body, field, options: { label?: string; max?: number } = {}) => {
  const value = asTrimmedString(body[field]);
  const label = options.label || field;

  if (!value) {
    return { ok: false, response: responses.error(400, `${label} es requerido`) };
  }

  if (options.max && value.length > options.max) {
    return { ok: false, response: responses.error(400, `${label} excede ${options.max} caracteres`) };
  }

  return { ok: true, value };
};

const validateOptionalString = (body, field, options: { label?: string; max?: number; nullable?: boolean } = {}) => {
  if (body[field] === undefined || body[field] === null) {
    return { ok: true, value: options.nullable ? null : undefined };
  }

  const value = asTrimmedString(body[field]);
  const label = options.label || field;

  if (options.max && value.length > options.max) {
    return { ok: false, response: responses.error(400, `${label} excede ${options.max} caracteres`) };
  }

  return { ok: true, value };
};

const validateEmail = (email, label = "email") => {
  const value = asTrimmedString(email).toLowerCase();

  if (!value) {
    return { ok: false, response: responses.error(400, `${label} es requerido`) };
  }

  if (value.length > TEXT_LIMITS.email || !EMAIL_REGEX.test(value)) {
    return { ok: false, response: responses.error(400, `${label} invalido`) };
  }

  return { ok: true, value };
};

const validateStringArray = (value, options: { label?: string; maxItems?: number; maxItemLength?: number } = {}) => {
  const label = options.label || "lista";

  if (value === undefined || value === null) return { ok: true, value: [] };
  if (!Array.isArray(value)) {
    return { ok: false, response: responses.error(400, `${label} debe ser una lista`) };
  }

  const maxItems = options.maxItems || 20;
  const maxItemLength = options.maxItemLength || 80;

  if (value.length > maxItems) {
    return { ok: false, response: responses.error(400, `${label} permite maximo ${maxItems} elementos`) };
  }

  const normalized = [];
  for (const item of value) {
    const text = asTrimmedString(item);
    if (!text) continue;
    if (text.length > maxItemLength) {
      return { ok: false, response: responses.error(400, `Cada elemento de ${label} debe tener maximo ${maxItemLength} caracteres`) };
    }
    normalized.push(text);
  }

  return { ok: true, value: normalized };
};

const parsePositiveLimit = (value, fallback = 20, max = 50) => {
  const limit = Number.parseInt(String(value || fallback), 10);
  if (!Number.isFinite(limit) || limit < 1) return fallback;
  return Math.min(limit, max);
};

const encodeToken = (key) => key ? Buffer.from(JSON.stringify(key)).toString("base64") : null;
const decodeToken = (token) => token ? JSON.parse(Buffer.from(token, "base64").toString()) : undefined;

const validateUrlString = (value, label) => {
  if (value === undefined || value === null || value === "") return { ok: true, value: null };
  const text = asTrimmedString(value);
  if (text.length > TEXT_LIMITS.url) {
    return { ok: false, response: responses.error(400, `${label} excede ${TEXT_LIMITS.url} caracteres`) };
  }
  if (!/^https?:\/\/[^\s]+$/i.test(text)) {
    return { ok: false, response: responses.error(400, `${label} debe ser una URL http o https valida`) };
  }
  return { ok: true, value: text };
};

module.exports = {
  TEXT_LIMITS,
  asTrimmedString,
  decodeToken,
  encodeToken,
  parseJsonBody,
  parsePositiveLimit,
  validateEmail,
  validateOptionalString,
  validateRequiredString,
  validateStringArray,
  validateUrlString
};
