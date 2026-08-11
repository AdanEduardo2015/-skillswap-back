const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { ROLES, getUserByEmail, requireAuthenticatedUser } = require("../utils/auth");
const { createNotification } = require("../utils/notifications");
const {
  TEXT_LIMITS,
  decodeToken,
  encodeToken,
  parseJsonBody,
  parsePositiveLimit,
  validateOptionalString,
  validateRequiredString
} = require("../utils/validation");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

const TARGET_TYPES = new Set(["publication", "creator"]);

const buildTargetKey = (targetType, targetId) => `${targetType}#${targetId}`;

const getTarget = async (targetType, targetId) => {
  if (targetType === "publication") {
    const { Item } = await docClient.send(new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(targetId) }
    }));

    if (!Item || Item.status === "hidden" || Item.status === "deleted") return null;
    return Item;
  }

  const user = await getUserByEmail(docClient, targetId);
  if (!user || ![ROLES.CREATOR, ROLES.ADMIN].includes(user.role)) return null;
  return user;
};

const updateTargetRating = async (targetType, targetId, target, newRating, previousRating) => {
  const currentAvg = Number(target.ratingAvg || 0);
  const currentCount = Number(target.ratingCount || 0);
  const isNewRating = previousRating === null || previousRating === undefined;
  const nextCount = isNewRating ? currentCount + 1 : currentCount;
  const totalBefore = currentAvg * currentCount;
  const nextTotal = isNewRating
    ? totalBefore + newRating
    : totalBefore - Number(previousRating) + newRating;
  const nextAvg = nextCount > 0 ? Number((nextTotal / nextCount).toFixed(2)) : 0;
  const tableName = targetType === "publication"
    ? process.env.PUBLICATIONS_TABLE
    : process.env.USERS_TABLE;
  const key = targetType === "publication"
    ? { id: String(targetId) }
    : { email: String(targetId) };

  await docClient.send(new UpdateCommand({
    TableName: tableName,
    Key: key,
    UpdateExpression: "SET ratingAvg = :avg, ratingCount = :count, updatedAt = :updatedAt",
    ConditionExpression: targetType === "publication"
      ? "attribute_exists(id)"
      : "attribute_exists(email)",
    ExpressionAttributeValues: {
      ":avg": nextAvg,
      ":count": nextCount,
      ":updatedAt": new Date().toISOString()
    }
  }));

  return {
    ratingAvg: nextAvg,
    ratingCount: nextCount
  };
};

module.exports.create = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    const targetType = String(body.targetType || "").trim();
    const targetValidation = validateRequiredString(body, "targetId", { max: TEXT_LIMITS.id });
    if (!targetValidation.ok) return targetValidation.response;

    const commentValidation = validateOptionalString(body, "comment", { max: TEXT_LIMITS.comment });
    if (!commentValidation.ok) return commentValidation.response;

    const targetId = targetValidation.value;
    const rating = Number(body.rating);

    if (!TARGET_TYPES.has(targetType)) {
      return responses.error(400, "targetType debe ser publication o creator");
    }

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return responses.error(400, "rating debe ser un entero entre 1 y 5");
    }

    if (targetType === "creator" && targetId === auth.email) {
      return responses.error(400, "No puedes calificarte a ti mismo");
    }

    const target = await getTarget(targetType, targetId);
    if (!target) {
      return responses.error(404, "Recurso a calificar no encontrado");
    }

    const targetKey = buildTargetKey(targetType, targetId);
    const existingRating = await docClient.send(new GetCommand({
      TableName: process.env.RATINGS_TABLE,
      Key: {
        targetKey,
        email: String(auth.email)
      }
    }));

    const now = new Date().toISOString();
    const previousRating = existingRating.Item ? Number(existingRating.Item.rating) : null;
    const ratingSummary = await updateTargetRating(targetType, targetId, target, rating, previousRating);

    const item = {
      targetKey,
      targetType,
      targetId,
      email: String(auth.email),
      rating,
      comment: commentValidation.value || "",
      createdAt: existingRating.Item?.createdAt || now,
      updatedAt: now
    };

    await docClient.send(new PutCommand({
      TableName: process.env.RATINGS_TABLE,
      Item: item
    }));

    await createNotification(docClient, {
      recipientEmail: targetType === "publication" ? (target.creatorEmail || target.userEmail) : targetId,
      actorEmail: auth.email,
      type: "content_rated",
      message: targetType === "publication" ? "Alguien califico tu publicacion" : "Tu perfil fue calificado",
      targetType,
      targetId,
      metadata: { rating }
    });

    return responses.success({
      message: previousRating === null ? "Calificacion creada" : "Calificacion actualizada",
      rating: item,
      summary: ratingSummary
    });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Recurso a calificar no encontrado");
    }
    return responses.error(500, err.message);
  }
};

const listByTarget = async (event, targetType, targetId) => {
  const limit = parsePositiveLimit(event.queryStringParameters?.limit);
  const nextToken = event.queryStringParameters?.nextToken;

  if (!targetId) {
    return responses.error(400, "targetId es requerido");
  }

  const { Items, LastEvaluatedKey } = await docClient.send(new QueryCommand({
    TableName: process.env.RATINGS_TABLE,
    KeyConditionExpression: "targetKey = :targetKey",
    ExpressionAttributeValues: {
      ":targetKey": buildTargetKey(targetType, targetId)
    },
    Limit: limit,
    ExclusiveStartKey: decodeToken(nextToken)
  }));

  return responses.success({
    ratings: Items || [],
    nextToken: encodeToken(LastEvaluatedKey)
  });
};

module.exports.listPublicationRatings = async (event) => {
  try {
    const publicationId = event.pathParameters?.id || event.queryStringParameters?.id;
    return await listByTarget(event, "publication", publicationId);
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.listCreatorRatings = async (event) => {
  try {
    const creatorEmail = event.pathParameters?.email || event.queryStringParameters?.email;
    return await listByTarget(event, "creator", creatorEmail);
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
