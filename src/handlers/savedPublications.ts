const { DynamoDBDocumentClient, DeleteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { requireAuthenticatedUser } = require("../utils/auth");
const { enrichPublicationAuthors } = require("../utils/publicationAuthors");
const { TEXT_LIMITS, parseJsonBody, parsePositiveLimit, validateRequiredString } = require("../utils/validation");
const { createNotification } = require("../utils/notifications");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

const encodeToken = (key) => key ? Buffer.from(JSON.stringify(key)).toString("base64") : null;
const decodeToken = (token) => token ? JSON.parse(Buffer.from(token, "base64").toString()) : undefined;

const getActivePublication = async (publicationId) => {
  const { Item } = await docClient.send(new GetCommand({
    TableName: process.env.PUBLICATIONS_TABLE,
    Key: { id: String(publicationId) }
  }));

  if (!Item || Item.status === "hidden" || Item.status === "deleted") return null;
  return Item;
};

module.exports.save = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const publicationValidation = validateRequiredString(parsed.body, "publicationId", { max: TEXT_LIMITS.id });
    if (!publicationValidation.ok) return publicationValidation.response;

    const publicationId = publicationValidation.value;

    const publication = await getActivePublication(publicationId);
    if (!publication) {
      return responses.error(404, "Publicacion no encontrada");
    }

    await docClient.send(new PutCommand({
      TableName: process.env.SAVED_PUBLICATIONS_TABLE,
      Item: {
        email: String(auth.email),
        publicationId: String(publicationId),
        createdAt: new Date().toISOString()
      },
      ConditionExpression: "attribute_not_exists(email) AND attribute_not_exists(publicationId)"
    }));

    await docClient.send(new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) },
      UpdateExpression: "SET #savedCount = if_not_exists(#savedCount, :zero) + :one",
      ConditionExpression: "attribute_exists(id) AND (#status = :active OR attribute_not_exists(#status))",
      ExpressionAttributeNames: {
        "#savedCount": "savedCount",
        "#status": "status"
      },
      ExpressionAttributeValues: {
        ":zero": 0,
        ":one": 1,
        ":active": "active"
      }
    }));

    const actorName = auth.user?.username || auth.user?.name || auth.email;
    await createNotification(docClient, {
      recipientEmail: publication.creatorEmail || publication.authorEmail || publication.userEmail,
      actorEmail: auth.email,
      type: "save",
      message: `${actorName} guardó tu publicación`,
      targetType: "publication",
      targetId: publicationId,
      metadata: { publicationTitle: publication.title }
    });

    return responses.created({ message: "Publicacion guardada" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(409, "La publicacion ya esta guardada");
    }
    return responses.error(500, err.message);
  }
};

module.exports.unsave = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const publicationValidation = validateRequiredString(parsed.body, "publicationId", { max: TEXT_LIMITS.id });
    if (!publicationValidation.ok) return publicationValidation.response;

    const publicationId = publicationValidation.value;

    await docClient.send(new DeleteCommand({
      TableName: process.env.SAVED_PUBLICATIONS_TABLE,
      Key: {
        email: String(auth.email),
        publicationId: String(publicationId)
      },
      ConditionExpression: "attribute_exists(email) AND attribute_exists(publicationId)"
    }));

    await docClient.send(new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) },
      UpdateExpression: "SET #savedCount = #savedCount - :one",
      ConditionExpression: "attribute_exists(id) AND #savedCount >= :one",
      ExpressionAttributeNames: {
        "#savedCount": "savedCount"
      },
      ExpressionAttributeValues: {
        ":one": 1
      }
    }));

    return responses.success({ message: "Publicacion removida de guardados" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "La publicacion no estaba guardada");
    }
    return responses.error(500, err.message);
  }
};

module.exports.list = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const limit = parsePositiveLimit(event.queryStringParameters?.limit);
    const nextToken = event.queryStringParameters?.nextToken;

    const { Items, LastEvaluatedKey } = await docClient.send(new QueryCommand({
      TableName: process.env.SAVED_PUBLICATIONS_TABLE,
      KeyConditionExpression: "email = :email",
      ExpressionAttributeValues: {
        ":email": String(auth.email)
      },
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken),
      ScanIndexForward: false
    }));

    const publications = await Promise.all((Items || []).map(async (saved) => {
      const publication = await getActivePublication(saved.publicationId);
      if (!publication) return null;
      return {
        ...publication,
        isSaved: true
      };
    }));

    const enrichedPublications = await enrichPublicationAuthors(docClient, publications.filter(Boolean));

    return responses.success({
      items: enrichedPublications,
      nextToken: encodeToken(LastEvaluatedKey)
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
