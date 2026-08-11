const responses = require("../utils/responses");
const { requireAuthenticatedUser } = require("../utils/auth");
const { parseJsonBody, validateRequiredString } = require("../utils/validation");
const { createDynamoDbClient } = require("../utils/awsClients");
const { DynamoDBDocumentClient } = require("@aws-sdk/lib-dynamodb");

const dynamoClient = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(dynamoClient);

const ONE_MB = 1024 * 1024;
const DEFAULT_PROXY_BODY_LIMIT_BYTES = 8 * ONE_MB;
const DEFAULT_MAX_IMAGE_BYTES = 5 * ONE_MB;

const parsePositiveInteger = (value, fallback) => {
  const parsed = Number.parseInt(String(value || ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const getProxyBodyLimitBytes = () =>
  parsePositiveInteger(process.env.MEDIA_UPLOAD_PROXY_MAX_BODY_BYTES, DEFAULT_PROXY_BODY_LIMIT_BYTES);

const getMaxImageBytes = () =>
  parsePositiveInteger(process.env.MEDIA_MAX_IMAGE_BYTES, DEFAULT_MAX_IMAGE_BYTES);

const formatMb = (bytes) => `${Math.floor(bytes / ONE_MB)} MB`;

module.exports.upload = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event, { maxBytes: getProxyBodyLimitBytes() });
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    const uploadUrlValidation = validateRequiredString(body, "uploadUrl");
    if (!uploadUrlValidation.ok) return uploadUrlValidation.response;

    const contentTypeValidation = validateRequiredString(body, "contentType");
    if (!contentTypeValidation.ok) return contentTypeValidation.response;

    const contentType = String(contentTypeValidation.value).trim().toLowerCase();
    if (contentType.startsWith("video/")) {
      return responses.error(400, "Los videos deben subirse directo a S3 con URL prefirmada");
    }

    if (!contentType.startsWith("image/")) {
      return responses.error(400, "contentType debe ser una imagen valida");
    }

    const fileBase64 = validateRequiredString(body, "fileBase64");
    if (!fileBase64.ok) return fileBase64.response;

    const fileBuffer = Buffer.from(fileBase64.value, "base64");
    const maxImageBytes = getMaxImageBytes();
    if (fileBuffer.byteLength > maxImageBytes) {
      return responses.error(400, `La imagen no puede superar ${formatMb(maxImageBytes)}.`);
    }

    const response = await fetch(uploadUrlValidation.value, {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
      },
      body: fileBuffer,
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return responses.error(502, detail || `No se pudo subir el archivo (${response.status})`);
    }

    return responses.success({ ok: true });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
