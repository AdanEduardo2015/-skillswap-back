const { PutCommand } = require("@aws-sdk/lib-dynamodb");
const { v4: uuidv4 } = require("uuid");

const createNotification = async (docClient, payload) => {
  if (!payload?.recipientEmail) return null;
  if (payload.actorEmail && String(payload.actorEmail) === String(payload.recipientEmail)) return null;

  const now = new Date().toISOString();
  const item = {
    id: uuidv4(),
    recipientEmail: String(payload.recipientEmail),
    actorEmail: payload.actorEmail ? String(payload.actorEmail) : null,
    type: String(payload.type),
    message: String(payload.message),
    targetType: payload.targetType ? String(payload.targetType) : null,
    targetId: payload.targetId ? String(payload.targetId) : null,
    isRead: false,
    createdAt: now,
    metadata: payload.metadata || {}
  };

  await docClient.send(new PutCommand({
    TableName: process.env.NOTIFICATIONS_TABLE,
    Item: item
  }));

  return item;
};

module.exports = {
  createNotification
};
