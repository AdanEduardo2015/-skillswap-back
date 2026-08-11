const corsHeaders = {
  "Access-Control-Allow-Origin": process.env.CORS_ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Credentials": "false",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Local-User-Email,X-Local-User-Role,X-Apigw-Claims,X-Apigw-Claim-Email,X-Amz-Date,X-Api-Key,X-Amz-Security-Token",
  "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

module.exports.success = (body) => ({
  statusCode: 200,
  headers: corsHeaders,
  body: JSON.stringify(body),
});

module.exports.created = (body) => ({
  statusCode: 201,
  headers: corsHeaders,
  body: JSON.stringify(body),
});

module.exports.error = (statusCode, message) => ({
  statusCode: statusCode || 500,
  headers: corsHeaders,
  body: JSON.stringify({ message: message || "Error interno del servidor" }),
});
