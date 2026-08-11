const allowedOrigins = new Set(
  (process.env.CORS_ALLOWED_ORIGINS || "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);

if (process.env.CORS_ALLOWED_ORIGIN) {
  allowedOrigins.add(process.env.CORS_ALLOWED_ORIGIN.trim());
}

const getHeader = (headers, name) => {
  const normalizedName = String(name).toLowerCase();
  return Object.entries(headers || {}).find(([key]) => key.toLowerCase() === normalizedName)?.[1] || null;
};

const getAllowedOrigin = (event) => {
  const requestOrigin = getHeader(event?.headers, "origin");

  if (requestOrigin && allowedOrigins.has(String(requestOrigin))) {
    return String(requestOrigin);
  }

  return "http://localhost:5173";
};

module.exports.preflight = async (event) => ({
  statusCode: 204,
  headers: {
    "Access-Control-Allow-Origin": getAllowedOrigin(event),
    "Access-Control-Allow-Credentials": "false",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Local-User-Email,X-Local-User-Role,X-Apigw-Claims,X-Apigw-Claim-Email,X-Amz-Date,X-Api-Key,X-Amz-Security-Token",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Max-Age": "86400",
  },
  body: "",
});
