const { DynamoDBDocumentClient, QueryCommand, ScanCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { requireAdmin, requireAuthenticatedUser } = require("../utils/auth");
const {
  decodeToken,
  encodeToken,
  parseJsonBody,
  parsePositiveLimit,
  validateRequiredString,
} = require("../utils/validation");
const {
  APPEAL_STATUSES,
  allowedAppealStatuses,
  createAppeal,
  getAppealsBySanctionId,
  getAppealsByUserEmail,
  resolveAppeal,
} = require("../utils/appeals");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

module.exports.create = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event, { allowBanned: true });
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const { sanctionId, userExplanation, evidenceUrl, evidenceType } = parsed.body || {};

    const sanctionIdValidation = validateRequiredString(parsed.body || {}, "sanctionId", {
      label: "ID de sanción",
      max: 128,
    });
    if (!sanctionIdValidation.ok) return sanctionIdValidation.response;

    const appeal = await createAppeal(docClient, {
      sanctionId: sanctionIdValidation.value,
      userEmail: auth.email,
      userName: auth.user?.username || auth.email,
      userExplanation,
      evidenceUrl,
      evidenceType,
    });

    return responses.created({
      message: "Apelación enviada exitosamente",
      appeal,
    });
  } catch (err) {
    console.error("Error en createAppeal:", err);
    if (err.name === "SanctionNotFound") {
      return responses.error(404, err.message);
    }
    if (err.name === "UnauthorizedAppeal") {
      return responses.error(403, err.message);
    }
    if (err.name === "DuplicateAppeal" || err.name === "ValidationError") {
      return responses.error(400, err.message);
    }
    return responses.error(500, err.message || "Error al procesar la apelación");
  }
};

module.exports.listMine = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event, { allowBanned: true });
    let email = auth.ok ? auth.email : null;

    if (!email) {
      const { getRequesterEmail } = require("../utils/auth");
      email = getRequesterEmail(event);
    }

    if (!email) {
      return responses.success({ appeals: [] });
    }

    const appeals = await getAppealsByUserEmail(docClient, email);
    return responses.success({ appeals: appeals || [] });
  } catch (err) {
    console.error("Error en listMineAppeals:", err);
    return responses.success({ appeals: [] });
  }
};

module.exports.getBySanction = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event, { allowBanned: true });
    if (!auth.ok) return auth.response;

    const sanctionId = event.pathParameters?.sanctionId;
    if (!sanctionId) return responses.error(400, "sanctionId es requerido");

    const appeals = await getAppealsBySanctionId(docClient, sanctionId);
    return responses.success({ appeals, appeal: appeals[0] || null });
  } catch (err) {
    console.error("Error en getBySanctionAppeal:", err);
    return responses.error(500, err.message);
  }
};

module.exports.listAdmin = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;
    if (!auth.user) return responses.error(401, "No autorizado");

    const params = event.queryStringParameters || {};
    const limit = parsePositiveLimit(params.limit, 20);
    const nextToken = params.nextToken;
    const status = String(params.status || "all").trim();

    let command;
    if (allowedAppealStatuses.has(status)) {
      command = new QueryCommand({
        TableName: process.env.APPEALS_TABLE,
        IndexName: "StatusCreatedAtIndex",
        KeyConditionExpression: "#status = :status",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: { ":status": status },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: decodeToken(nextToken),
      });
    } else {
      command = new ScanCommand({
        TableName: process.env.APPEALS_TABLE,
        Limit: limit,
        ExclusiveStartKey: decodeToken(nextToken),
      });
    }

    const { Items, LastEvaluatedKey } = await docClient.send(command).catch((dbErr) => {
      console.error("Error consultando la tabla de apelaciones:", dbErr);
      return { Items: [], LastEvaluatedKey: null };
    });

    let appeals = Items || [];
    if (!allowedAppealStatuses.has(status)) {
      appeals.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    }

    return responses.success({ appeals, nextToken: encodeToken(LastEvaluatedKey) });
  } catch (err) {
    console.error("Error en listAdminAppeals:", err);
    return responses.success({ appeals: [], nextToken: null });
  }
};

module.exports.resolve = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const id = event.pathParameters?.id;
    if (!id) return responses.error(400, "ID de apelación es requerido");

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const { action, decisionReason } = parsed.body || {};
    if (!action) return responses.error(400, "action es requerido (lift_sanction, keep_sanction, request_info)");

    const updatedAppeal = await resolveAppeal(docClient, id, auth.email, action, decisionReason);

    return responses.success({
      message: "Apelación resuelta correctamente",
      appeal: updatedAppeal,
    });
  } catch (err) {
    console.error("Error en resolveAppeal:", err);
    if (err.name === "AppealNotFound") {
      return responses.error(404, err.message);
    }
    if (err.name === "ValidationError") {
      return responses.error(400, err.message);
    }
    return responses.error(500, err.message);
  }
};
