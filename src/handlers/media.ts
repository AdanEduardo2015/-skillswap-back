const { S3Client, PutObjectCommand } = require("@aws-sdk/client-s3");
const { DynamoDBDocumentClient } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const responses = require("../utils/responses");
const { requireAuthenticatedUser } = require("../utils/auth");
const { TEXT_LIMITS, parseJsonBody, validateRequiredString } = require("../utils/validation");

const isTruthy = (value) => ["1", "true", "yes", "si"].includes(String(value || "").trim().toLowerCase());
const trimTrailingSlash = (value) => String(value || "").replace(/\/$/, "");
const ONE_MB = 1024 * 1024;
const DEFAULT_MAX_IMAGE_BYTES = 5 * ONE_MB;
const DEFAULT_MAX_VIDEO_BYTES = 100 * ONE_MB;
const parseMaxBytes = (value, fallback) => {
  const parsed = Number.parseInt(String(value || ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};
const MAX_UPLOAD_BYTES = {
  image: parseMaxBytes(process.env.MEDIA_MAX_IMAGE_BYTES, DEFAULT_MAX_IMAGE_BYTES),
  video: parseMaxBytes(process.env.MEDIA_MAX_VIDEO_BYTES, DEFAULT_MAX_VIDEO_BYTES),
};
const formatMb = (bytes) => `${Math.floor(bytes / ONE_MB)} MB`;

const getS3Endpoint = () =>
  String(process.env.S3_ENDPOINT || (process.env.IS_OFFLINE ? "http://localhost:4569" : "")).trim();

const getS3Config = () => {
  const endpoint = getS3Endpoint();
  if (!endpoint) return {};

  return {
    forcePathStyle: isTruthy(process.env.S3_FORCE_PATH_STYLE ?? "true"),
    endpoint,
    region: process.env.S3_REGION || process.env.AWS_REGION || "us-east-1",
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || "S3RVER",
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY || "S3RVER",
    },
    requestChecksumCalculation: "WHEN_REQUIRED"
  };
};

const getPublicFileUrl = (bucketName, key) => {
  const configuredBaseUrl = trimTrailingSlash(process.env.MEDIA_PUBLIC_BASE_URL);
  if (configuredBaseUrl) return `${configuredBaseUrl}/${key}`;

  const endpoint = getS3Endpoint();
  if (endpoint) return `${trimTrailingSlash(endpoint)}/${bucketName}/${key}`;

  return `https://${bucketName}.s3.amazonaws.com/${key}`;
};

const s3Client = new S3Client(getS3Config());
const dynamoClient = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(dynamoClient);

const ALLOWED_MEDIA = {
  image: {
    folder: "images",
    mimeTypes: new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]),
    extensions: new Set(["jpg", "jpeg", "png", "webp", "gif"])
  },
  video: {
    folder: "videos",
    mimeTypes: new Set(["video/mp4"]),
    extensions: new Set(["mp4"])
  }
};

const MIME_BY_EXTENSION = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4"
};

const normalizeUploadContext = (context) => {
  const value = String(context || "").trim().toLowerCase();
  if (["publication", "publications"].includes(value)) return "publications";
  if (["profile", "profiles"].includes(value)) return "profile";
  return "";
};

const normalizeMediaType = (type, fileType, extension) => {
  const value = String(type || "").trim().toLowerCase();
  if (["image", "images"].includes(value)) return "image";
  if (["video", "videos"].includes(value)) return "video";
  if (String(fileType || "").startsWith("image/")) return "image";
  if (String(fileType || "").startsWith("video/")) return "video";
  if (ALLOWED_MEDIA.image.extensions.has(extension)) return "image";
  if (ALLOWED_MEDIA.video.extensions.has(extension)) return "video";
  return "";
};

const sanitizeFileName = (fileName) => {
  const raw = String(fileName || "").replace(/\\/g, "/").split("/").pop() || "";
  const lastDotIndex = raw.lastIndexOf(".");
  if (lastDotIndex === -1) {
    return raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
  }

  const namePart = raw.slice(0, lastDotIndex);
  const extPart = raw.slice(lastDotIndex + 1);

  const cleanName = namePart
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  const cleanExt = extPart
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

  return `${cleanName || "file"}.${cleanExt}`;
};

const getExtension = (fileName) => {
  const parts = String(fileName).toLowerCase().split(".");
  return parts.length > 1 ? parts.pop() : "";
};

const parseOptionalFileSize = (value) => {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }

  const fileSize = Number(value);
  if (!Number.isFinite(fileSize) || fileSize <= 0 || !Number.isInteger(fileSize)) {
    return { ok: false, response: responses.error(400, "fileSize debe ser un numero entero positivo") };
  }

  return { ok: true, value: fileSize };
};

module.exports.getPresignedUrl = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    const fileNameValidation = validateRequiredString(body, "fileName", { max: TEXT_LIMITS.fileName });
    if (!fileNameValidation.ok) return fileNameValidation.response;

    const safeFileName = sanitizeFileName(fileNameValidation.value);
    const extension = getExtension(safeFileName);

    if (!safeFileName || !extension) {
      return responses.error(400, "fileName debe incluir una extension valida");
    }

    const rawFileType = String(body.fileType || "").trim().toLowerCase();
    if (rawFileType.length > 120) {
      return responses.error(400, "fileType debe tener maximo 120 caracteres");
    }

    const fileType = rawFileType || MIME_BY_EXTENSION[extension] || "";
    const mediaType = normalizeMediaType(body.type, fileType, extension);
    const uploadContext = normalizeUploadContext(body.context);
    const mediaConfig = ALLOWED_MEDIA[mediaType];

    if (!mediaConfig) {
      return responses.error(400, "type debe ser image o video");
    }

    if (uploadContext === "publications" && mediaType !== "video") {
      return responses.error(400, "Las publicaciones solo permiten subir videos");
    }

    if (!mediaConfig.mimeTypes.has(fileType) || !mediaConfig.extensions.has(extension)) {
      return responses.error(400, "Tipo de archivo no permitido");
    }

    const fileSizeValidation = parseOptionalFileSize(body.fileSize);
    if (!fileSizeValidation.ok) return fileSizeValidation.response;

    const maxBytes = MAX_UPLOAD_BYTES[mediaType];
    if (fileSizeValidation.value !== null && fileSizeValidation.value > maxBytes) {
      const label = mediaType === "video" ? "El video" : "La imagen";
      return responses.error(400, `${label} no puede superar ${formatMb(maxBytes)}.`);
    }
    
    const key = `${mediaConfig.folder}/${Date.now()}-${safeFileName}`;
    const bucketName = process.env.MEDIA_BUCKET;
    if (!bucketName) {
      return responses.error(500, "MEDIA_BUCKET no esta configurado");
    }

    const command = new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      ContentType: fileType,
      CacheControl: "no-store, no-cache, must-revalidate",
    });

    const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: 900 });
    const fileUrl = getPublicFileUrl(bucketName, key);

    return responses.success({ uploadUrl, fileUrl, contentType: fileType });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
