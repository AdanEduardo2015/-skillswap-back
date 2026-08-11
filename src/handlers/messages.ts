const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const { v4: uuidv4 } = require("uuid");
const responses = require("../utils/responses");
const { ROLES, requireAdmin, requireAuthenticatedUser } = require("../utils/auth");
const {
  TEXT_LIMITS,
  decodeToken,
  encodeToken,
  parseJsonBody,
  parsePositiveLimit,
  validateEmail,
  validateRequiredString,
} = require("../utils/validation");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);
const MESSAGE_SETTINGS_KEY = "__app_settings#messages";

const buildThreadKey = (leftEmail, rightEmail) =>
  [String(leftEmail).toLowerCase(), String(rightEmail).toLowerCase()].sort().join("#");

const isVisibleMessage = (message) => message && message.status !== "deleted";

const getMessageSettings = async () => {
  const { Item } = await docClient.send(new GetCommand({
    TableName: process.env.USERS_TABLE,
    Key: { email: MESSAGE_SETTINGS_KEY },
  }));

  return {
    messagesEnabled: Item?.messagesEnabled === true,
    updatedAt: Item?.updatedAt || null,
    updatedBy: Item?.updatedBy || null,
  };
};

const ensureMessagesAvailable = async (auth) => {
  if (auth.user?.role === ROLES.ADMIN) {
    return responses.error(403, "El administrador no puede usar mensajes");
  }

  const settings = await getMessageSettings();
  if (!settings.messagesEnabled) {
    return responses.error(403, "Mensajes deshabilitados");
  }

  return null;
};

const getUser = async (email) => {
  const { Item } = await docClient.send(new GetCommand({
    TableName: process.env.USERS_TABLE,
    Key: { email: String(email).toLowerCase() },
  }));
  return Item || null;
};

const getMessageById = async (id) => {
  const { Items } = await docClient.send(new QueryCommand({
    TableName: process.env.MESSAGES_TABLE,
    IndexName: "MessageIdIndex",
    KeyConditionExpression: "id = :id",
    ExpressionAttributeValues: {
      ":id": String(id),
    },
    Limit: 1,
  }));

  return Items?.[0] || null;
};

const toConversationSummary = (message, currentEmail) => {
  const otherEmail = message.senderEmail === currentEmail ? message.recipientEmail : message.senderEmail;
  return {
    threadKey: message.threadKey,
    otherEmail,
    lastMessage: message.content,
    lastMessageAt: message.sentAt,
    lastMessageId: message.id,
    unreadCount: message.recipientEmail === currentEmail && !message.readAt ? 1 : 0,
  };
};

module.exports.send = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const unavailableResponse = await ensureMessagesAvailable(auth);
    if (unavailableResponse) return unavailableResponse;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const recipientValidation = validateEmail(parsed.body.recipientEmail || parsed.body.destinatario, "recipientEmail");
    if (!recipientValidation.ok) return recipientValidation.response;

    const contentValidation = validateRequiredString(parsed.body, "content", {
      label: "content",
      max: TEXT_LIMITS.message,
    });
    if (!contentValidation.ok) return contentValidation.response;

    const senderEmail = String(auth.email).toLowerCase();
    const recipientEmail = recipientValidation.value;
    if (senderEmail === recipientEmail) return responses.error(400, "No puedes enviarte mensajes a ti mismo");

    const recipient = await getUser(recipientEmail);
    if (!recipient) return responses.error(404, "Destinatario no encontrado");

    const now = new Date().toISOString();
    const id = uuidv4();
    const threadKey = buildThreadKey(senderEmail, recipientEmail);
    const message = {
      id,
      threadKey,
      messageKey: `${now}#${id}`,
      senderEmail,
      recipientEmail,
      content: contentValidation.value,
      sentAt: now,
      readAt: null,
      status: "sent",
    };

    await docClient.send(new PutCommand({
      TableName: process.env.MESSAGES_TABLE,
      Item: message,
      ConditionExpression: "attribute_not_exists(threadKey) AND attribute_not_exists(messageKey)",
    }));

    return responses.created({ message: "Mensaje enviado", privateMessage: message });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.listConversations = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event, { allowBanned: true });
    if (!auth.ok) return auth.response;

    const unavailableResponse = await ensureMessagesAvailable(auth);
    if (unavailableResponse) return unavailableResponse;

    const email = String(auth.email).toLowerCase();
    const limit = parsePositiveLimit(event.queryStringParameters?.limit, 20, 50);

    const [receivedResult, sentResult] = await Promise.all([
      docClient.send(new QueryCommand({
        TableName: process.env.MESSAGES_TABLE,
        IndexName: "RecipientSentAtIndex",
        KeyConditionExpression: "recipientEmail = :email",
        ExpressionAttributeValues: { ":email": email },
        ScanIndexForward: false,
        Limit: limit,
      })),
      docClient.send(new QueryCommand({
        TableName: process.env.MESSAGES_TABLE,
        IndexName: "SenderSentAtIndex",
        KeyConditionExpression: "senderEmail = :email",
        ExpressionAttributeValues: { ":email": email },
        ScanIndexForward: false,
        Limit: limit,
      })),
    ]);

    const byThread = new Map();
    for (const message of [...(receivedResult.Items || []), ...(sentResult.Items || [])]) {
      if (!isVisibleMessage(message)) continue;
      const current = byThread.get(message.threadKey);
      if (!current || String(message.sentAt) > String(current.sentAt)) {
        byThread.set(message.threadKey, message);
      }
    }

    const conversations = [...byThread.values()]
      .sort((left, right) => String(right.sentAt).localeCompare(String(left.sentAt)))
      .slice(0, limit)
      .map((message) => toConversationSummary(message, email));

    return responses.success({ conversations, nextToken: null });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.listThread = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event, { allowBanned: true });
    if (!auth.ok) return auth.response;

    const unavailableResponse = await ensureMessagesAvailable(auth);
    if (unavailableResponse) return unavailableResponse;

    const otherEmailValidation = validateEmail(event.pathParameters?.email, "email");
    if (!otherEmailValidation.ok) return otherEmailValidation.response;

    const limit = parsePositiveLimit(event.queryStringParameters?.limit, 50, 100);
    const nextToken = event.queryStringParameters?.nextToken;
    const currentEmail = String(auth.email).toLowerCase();
    const threadKey = buildThreadKey(currentEmail, otherEmailValidation.value);

    const command = new QueryCommand({
      TableName: process.env.MESSAGES_TABLE,
      KeyConditionExpression: "threadKey = :threadKey",
      ExpressionAttributeValues: {
        ":threadKey": threadKey,
      },
      ScanIndexForward: true,
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken),
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);
    return responses.success({
      threadKey,
      messages: (Items || []).filter(isVisibleMessage),
      nextToken: encodeToken(LastEvaluatedKey),
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.markRead = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event, { allowBanned: true });
    if (!auth.ok) return auth.response;

    const unavailableResponse = await ensureMessagesAvailable(auth);
    if (unavailableResponse) return unavailableResponse;

    const idValidation = validateRequiredString(event.pathParameters || {}, "id", {
      label: "id de mensaje",
      max: TEXT_LIMITS.id,
    });
    if (!idValidation.ok) return idValidation.response;

    const message = await getMessageById(idValidation.value);
    if (!message || message.recipientEmail !== String(auth.email).toLowerCase()) {
      return responses.error(404, "Mensaje no encontrado");
    }

    const now = new Date().toISOString();
    const { Attributes } = await docClient.send(new UpdateCommand({
      TableName: process.env.MESSAGES_TABLE,
      Key: { threadKey: message.threadKey, messageKey: message.messageKey },
      UpdateExpression: "SET readAt = :readAt, #status = :status",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":readAt": now,
        ":status": "read",
        ":recipientEmail": String(auth.email).toLowerCase(),
      },
      ConditionExpression: "recipientEmail = :recipientEmail",
      ReturnValues: "ALL_NEW",
    }));

    return responses.success({ message: "Mensaje leido", privateMessage: Attributes });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Mensaje no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.remove = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event, { allowBanned: true });
    if (!auth.ok) return auth.response;

    const unavailableResponse = await ensureMessagesAvailable(auth);
    if (unavailableResponse) return unavailableResponse;

    const idValidation = validateRequiredString(event.pathParameters || {}, "id", {
      label: "id de mensaje",
      max: TEXT_LIMITS.id,
    });
    if (!idValidation.ok) return idValidation.response;

    const message = await getMessageById(idValidation.value);
    const email = String(auth.email).toLowerCase();
    if (!message || (message.senderEmail !== email && message.recipientEmail !== email)) {
      return responses.error(404, "Mensaje no encontrado");
    }

    const { Attributes } = await docClient.send(new UpdateCommand({
      TableName: process.env.MESSAGES_TABLE,
      Key: { threadKey: message.threadKey, messageKey: message.messageKey },
      UpdateExpression: "SET #status = :status",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":status": "deleted",
      },
      ReturnValues: "ALL_NEW",
    }));

    return responses.success({ message: "Mensaje eliminado", privateMessage: Attributes });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.getSettings = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event, { allowBanned: true });
    if (!auth.ok) return auth.response;

    const settings = await getMessageSettings();
    return responses.success({ messages: settings });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.updateSettings = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const enabled = parsed.body.messagesEnabled ?? parsed.body.enabled;
    if (typeof enabled !== "boolean") {
      return responses.error(400, "messagesEnabled debe ser booleano");
    }

    const now = new Date().toISOString();
    const settings = {
      email: MESSAGE_SETTINGS_KEY,
      itemType: "app-settings",
      key: "messages",
      messagesEnabled: enabled,
      updatedAt: now,
      updatedBy: auth.email,
    };

    await docClient.send(new PutCommand({
      TableName: process.env.USERS_TABLE,
      Item: settings,
    }));

    return responses.success({
      message: enabled ? "Mensajes habilitados" : "Mensajes deshabilitados",
      messages: {
        messagesEnabled: enabled,
        updatedAt: now,
        updatedBy: auth.email,
      },
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
