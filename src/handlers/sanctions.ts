const { DynamoDBDocumentClient, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { requireAdmin } = require("../utils/auth");
const {
  TEXT_LIMITS,
  decodeToken,
  encodeToken,
  parseJsonBody,
  parsePositiveLimit,
  validateEmail,
  validateOptionalString,
  validateRequiredString,
} = require("../utils/validation");
const {
  SANCTION_STATUSES,
  SANCTION_TYPES,
  allowedSanctionStatuses,
  allowedSanctionTypes,
  createSanctionAndApply,
  isBanSanctionType,
  liftSanctionById,
  syncUserBanState,
} = require("../utils/sanctions");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

const validateSanctionPayload = (body, adminEmail) => {
  const userEmailValidation = validateEmail(body.userEmail || body.email, "userEmail");
  if (!userEmailValidation.ok) return userEmailValidation;

  const type = String(body.type || SANCTION_TYPES.PERMANENT_BAN).trim();
  if (!allowedSanctionTypes.has(type)) {
    return {
      ok: false,
      response: responses.error(400, "type debe ser warning, temporary_ban, permanent_ban o content_restriction")
    };
  }

  const descriptionValidation = validateOptionalString(body, "description", {
    label: "description",
    max: TEXT_LIMITS.sanctionDescription,
  });
  if (!descriptionValidation.ok) return descriptionValidation;

  const startsAtValidation = validateOptionalString(body, "startsAt", { max: TEXT_LIMITS.id });
  if (!startsAtValidation.ok) return startsAtValidation;

  const endsAtValidation = validateOptionalString(body, "endsAt", { max: TEXT_LIMITS.id, nullable: true });
  if (!endsAtValidation.ok) return endsAtValidation;

  const reportIdValidation = validateOptionalString(body, "reportId", { max: TEXT_LIMITS.id, nullable: true });
  if (!reportIdValidation.ok) return reportIdValidation;

  const publicationIdValidation = validateOptionalString(body, "publicationId", { max: TEXT_LIMITS.id, nullable: true });
  if (!publicationIdValidation.ok) return publicationIdValidation;

  return {
    ok: true,
    value: {
      userEmail: userEmailValidation.value,
      type,
      description: descriptionValidation.value || "",
      startsAt: startsAtValidation.value,
      endsAt: endsAtValidation.value,
      reportId: reportIdValidation.value,
      publicationId: publicationIdValidation.value || null,
      createdBy: adminEmail,
    }
  };
};

module.exports.create = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const validation = validateSanctionPayload(parsed.body, auth.email);
    if (!validation.ok) return validation.response;

    const result = await createSanctionAndApply(docClient, validation.value);

    return responses.created({
      message: "Sancion creada",
      sanction: result.sanction,
      user: result.user,
    });
  } catch (err) {
    console.error(err);
    if (err.name === "UserNotFound" || err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Usuario no encontrado");
    }
    if (err.name === "PublicationNotFound") {
      return responses.error(404, "Publicacion no encontrada");
    }
    return responses.error(500, err.message);
  }
};

module.exports.list = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const params = event.queryStringParameters || {};
    const limit = parsePositiveLimit(params.limit, 20);
    const nextToken = params.nextToken;
    const status = String(params.status || SANCTION_STATUSES.ACTIVE).trim().toLowerCase();

    const emailParam = params.userEmail || params.email;
    if (emailParam) {
      const emailValidation = validateEmail(emailParam, "userEmail");
      if (!emailValidation.ok) {
        return responses.success({ sanctions: [], nextToken: null });
      }

      const command = new QueryCommand({
        TableName: process.env.SANCTIONS_TABLE,
        IndexName: "UserCreatedAtIndex",
        KeyConditionExpression: "userEmail = :email",
        FilterExpression: "#status = :status",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":email": emailValidation.value.toLowerCase(),
          ":status": status,
        },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: decodeToken(nextToken),
      });

      const { Items, LastEvaluatedKey } = await docClient.send(command).catch((dbErr) => {
        console.error("Error consultando sanciones por usuario:", dbErr);
        return { Items: [], LastEvaluatedKey: null };
      });
      return responses.success({ sanctions: Items || [], nextToken: encodeToken(LastEvaluatedKey) });
    }

    const command = new QueryCommand({
      TableName: process.env.SANCTIONS_TABLE,
      IndexName: "StatusCreatedAtIndex",
      KeyConditionExpression: "#status = :status",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":status": status },
      ScanIndexForward: false,
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken),
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command).catch((dbErr) => {
      console.error("Error consultando sanciones por estado:", dbErr);
      return { Items: [], LastEvaluatedKey: null };
    });

    return responses.success({ sanctions: Items || [], nextToken: encodeToken(LastEvaluatedKey) });
  } catch (err) {
    console.error("Error en sanctions.list:", err);
    return responses.success({ sanctions: [], nextToken: null });
  }
};

module.exports.listByUser = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const rawEmail = event.pathParameters?.email || event.queryStringParameters?.email;
    if (!rawEmail) {
      return responses.success({ sanctions: [], nextToken: null });
    }

    const emailValidation = validateEmail(rawEmail, "email");
    if (!emailValidation.ok) {
      return responses.success({ sanctions: [], nextToken: null });
    }

    const limit = parsePositiveLimit(event.queryStringParameters?.limit, 20);
    const nextToken = event.queryStringParameters?.nextToken;

    const command = new QueryCommand({
      TableName: process.env.SANCTIONS_TABLE,
      IndexName: "UserCreatedAtIndex",
      KeyConditionExpression: "userEmail = :email",
      ExpressionAttributeValues: {
        ":email": emailValidation.value.toLowerCase(),
      },
      ScanIndexForward: false,
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken),
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command).catch((dbErr) => {
      console.error("Error consultando sanciones del usuario:", dbErr);
      return { Items: [], LastEvaluatedKey: null };
    });

    return responses.success({ sanctions: Items || [], nextToken: encodeToken(LastEvaluatedKey) });
  } catch (err) {
    console.error("Error en sanctions.listByUser:", err);
    return responses.success({ sanctions: [], nextToken: null });
  }
};

module.exports.lift = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const idValidation = validateRequiredString(event.pathParameters || {}, "id", {
      label: "id de sancion",
      max: TEXT_LIMITS.id,
    });
    if (!idValidation.ok) return idValidation.response;

    const sanction = await liftSanctionById(docClient, idValidation.value, auth.email);
    const user = isBanSanctionType(sanction.type)
      ? await syncUserBanState(docClient, sanction.userEmail, sanction.id)
      : undefined;

    return responses.success({ message: "Sancion levantada", sanction, user });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Sancion activa no encontrada");
    }
    return responses.error(500, err.message);
  }
};
