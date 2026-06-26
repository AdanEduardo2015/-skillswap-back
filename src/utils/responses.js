const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Credentials": true,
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
