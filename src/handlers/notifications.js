const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, QueryCommand, UpdateCommand, DeleteCommand } = require("@aws-sdk/lib-dynamodb");
const responses = require("../utils/responses");

const isOffline = process.env.IS_OFFLINE;
const clientConfig = isOffline ? {
  region: "localhost",
  endpoint: "http://localhost:8000",
  credentials: { accessKeyId: "Mock", secretAccessKey: "Mock" }
} : {};

const client = new DynamoDBClient(clientConfig);
const docClient = DynamoDBDocumentClient.from(client);

module.exports.list = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const limit = parseInt(event.queryStringParameters?.limit || "20");
    const nextToken = event.queryStringParameters?.nextToken;

    const command = new QueryCommand({
      TableName: process.env.NOTIFICATIONS_TABLE,
      IndexName: "UserIndex",
      KeyConditionExpression: "recipientEmail = :email",
      ExpressionAttributeValues: {
        ":email": String(userEmail)
      },
      Limit: limit,
      ExclusiveStartKey: nextToken ? JSON.parse(Buffer.from(nextToken, 'base64').toString()) : undefined
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);

    return responses.success({
      notifications: Items || [],
      nextToken: LastEvaluatedKey ? Buffer.from(JSON.stringify(LastEvaluatedKey)).toString('base64') : null
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.read = async (event) => {
  try {
    const { id } = JSON.parse(event.body);

    if (!id) {
      return responses.error(400, "id es requerido");
    }

    const command = new UpdateCommand({
      TableName: process.env.NOTIFICATIONS_TABLE,
      Key: { id: String(id) },
      UpdateExpression: "SET isRead = :val",
      ExpressionAttributeValues: { ":val": true },
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Notificación leída", notification: Attributes });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.deleteAll = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;

    // Query all notifications for this user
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
      // Sequential deletes for simplicity in this version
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
