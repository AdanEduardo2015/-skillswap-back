const { DynamoDBDocumentClient, QueryCommand, UpdateCommand, DeleteCommand, GetCommand, PutCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { requireAdmin, requireAuthenticatedUser } = require("../utils/auth");
const {
  TEXT_LIMITS,
  decodeToken,
  encodeToken,
  parseJsonBody,
  parsePositiveLimit,
  validateRequiredString
} = require("../utils/validation");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

const isLocalDynamoTransientError = (error) => {
  if (!process.env.IS_OFFLINE) return false;

  const message = String(error?.message || "");
  return error?.code === "ECONNREFUSED" ||
    error?.name === "ResourceNotFoundException" ||
    message.includes("ECONNREFUSED") ||
    message.includes("Cannot do operations on a non-existent table");
};

module.exports.list = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;
    const limit = parsePositiveLimit(event.queryStringParameters?.limit);
    const nextToken = event.queryStringParameters?.nextToken;

    const command = new QueryCommand({
      TableName: process.env.NOTIFICATIONS_TABLE,
      IndexName: "UserIndex",
      KeyConditionExpression: "recipientEmail = :email",
      ExpressionAttributeValues: {
        ":email": String(userEmail)
      },
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken)
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);

    const enrichedNotifications = await Promise.all((Items || []).map(async (noti) => {
      if (noti.actorEmail) {
        const userCommand = new GetCommand({
          TableName: process.env.USERS_TABLE,
          Key: { email: String(noti.actorEmail) }
        });
        try {
          const { Item: user } = await docClient.send(userCommand);
          if (user) {
            return {
              ...noti,
              user: {
                email: user.email,
                username: user.username || user.name || "Usuario",
                profilePicUrl: user.profilePicture || user.profilePicUrl || null
              }
            };
          }
        } catch (err) {
          console.error("Error fetching notification actor:", err);
        }
      }
      return noti;
    }));

    return responses.success({
      notifications: enrichedNotifications,
      nextToken: encodeToken(LastEvaluatedKey)
    });
  } catch (err) {
    if (isLocalDynamoTransientError(err)) {
      return responses.success({
        notifications: [],
        nextToken: null
      });
    }
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.read = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const idValidation = validateRequiredString(parsed.body, "id", { max: TEXT_LIMITS.id });
    if (!idValidation.ok) return idValidation.response;

    const command = new UpdateCommand({
      TableName: process.env.NOTIFICATIONS_TABLE,
      Key: { id: idValidation.value },
      UpdateExpression: "SET isRead = :val",
      ExpressionAttributeNames: {
        "#recipientEmail": "recipientEmail"
      },
      ExpressionAttributeValues: {
        ":val": true,
        ":recipientEmail": String(auth.email)
      },
      ConditionExpression: "attribute_exists(id) AND #recipientEmail = :recipientEmail",
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Notificación leída", notification: Attributes });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Notificacion no encontrada");
    }
    return responses.error(500, err.message);
  }
};

module.exports.deleteAll = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;

    const queryCommand = new QueryCommand({
      TableName: process.env.NOTIFICATIONS_TABLE,
      IndexName: "UserIndex",
      KeyConditionExpression: "recipientEmail = :email",
      ExpressionAttributeValues: {
        ":email": String(userEmail)
      }
    });

    const { Items } = await docClient.send(queryCommand);

    if (Items && Items.length > 0) {
      for (const item of Items) {
        await docClient.send(new DeleteCommand({
          TableName: process.env.NOTIFICATIONS_TABLE,
          Key: { id: String(item.id) }
        }));
      }
    }

    return responses.success({ message: "Todas las notificaciones eliminadas" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

const NOTIFICATION_SETTINGS_KEY = "__app_settings#notifications";

const getNotificationSettings = async () => {
  try {
    const { Item } = await docClient.send(new GetCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: NOTIFICATION_SETTINGS_KEY },
    }));

    return {
      notificationsEnabled: Item?.notificationsEnabled !== false,
      updatedAt: Item?.updatedAt || null,
      updatedBy: Item?.updatedBy || null,
    };
  } catch (err) {
    return { notificationsEnabled: true };
  }
};

module.exports.getSettings = async (event) => {
  try {
    const settings = await getNotificationSettings();
    return responses.success({ success: true, notificationsEnabled: settings.notificationsEnabled, notifications: settings });
  } catch (err) {
    return responses.success({ success: true, notificationsEnabled: true, notifications: { notificationsEnabled: true } });
  }
};

module.exports.updateSettings = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const notificationsEnabled = Boolean(parsed.body.notificationsEnabled);
    const now = new Date().toISOString();

    const item = {
      email: NOTIFICATION_SETTINGS_KEY,
      notificationsEnabled,
      updatedAt: now,
      updatedBy: auth.email,
    };

    await docClient.send(new PutCommand({
      TableName: process.env.USERS_TABLE,
      Item: item,
    }));

    return responses.success({ success: true, message: "Configuracion de notificaciones actualizada", notificationsEnabled, notifications: item });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
