const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand, DeleteCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const responses = require("../utils/responses");

const isOffline = process.env.IS_OFFLINE;
const clientConfig = isOffline ? {
  region: "localhost",
  endpoint: "http://localhost:8000",
  credentials: { accessKeyId: "Mock", secretAccessKey: "Mock" }
} : {};

const client = new DynamoDBClient(clientConfig);
const docClient = DynamoDBDocumentClient.from(client);

module.exports.like = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const { targetId } = JSON.parse(event.body);

    if (!targetId) {
      return responses.error(400, "targetId es requerido");
    }

    const command = new PutCommand({
      TableName: process.env.LIKES_TABLE,
      Item: {
        targetId: String(targetId),
        email: String(userEmail),
        createdAt: new Date().toISOString()
      }
    });

    await docClient.send(command);

    // Increment likesCount in publications table
    const updatePubCommand = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(targetId) },
      UpdateExpression: "ADD likesCount :inc",
      ExpressionAttributeValues: { ":inc": 1 }
    });
    await docClient.send(updatePubCommand);

    return responses.created({ message: "Like registrado" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.unlike = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const { targetId } = JSON.parse(event.body);

    if (!targetId) {
      return responses.error(400, "targetId es requerido");
    }

    const command = new DeleteCommand({
      TableName: process.env.LIKES_TABLE,
      Key: {
        targetId: String(targetId),
        email: String(userEmail)
      }
    });

    await docClient.send(command);

    // Decrement likesCount in publications table
    const updatePubCommand = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(targetId) },
      UpdateExpression: "ADD likesCount :dec",
      ExpressionAttributeValues: { ":dec": -1 }
    });
    await docClient.send(updatePubCommand);

    return responses.success({ message: "Like eliminado" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
