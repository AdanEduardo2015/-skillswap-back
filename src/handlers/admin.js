const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, UpdateCommand, GetCommand } = require("@aws-sdk/lib-dynamodb");
const responses = require("../utils/responses");

const isOffline = process.env.IS_OFFLINE;
const clientConfig = isOffline ? {
  region: "localhost",
  endpoint: "http://localhost:8000",
  credentials: { accessKeyId: "Mock", secretAccessKey: "Mock" }
} : {};

const client = new DynamoDBClient(clientConfig);
const docClient = DynamoDBDocumentClient.from(client);

// Middleware-like helper to check if requester is admin
const isAdmin = async (email) => {
  const command = new GetCommand({
    TableName: process.env.USERS_TABLE,
    Key: { email: String(email) }
  });
  const { Item } = await docClient.send(command);
  return Item && Item.role === 'admin';
};

module.exports.makeModerator = async (event) => {
  try {
    const adminEmail = event.requestContext.authorizer.jwt.claims.email;
    const { email } = JSON.parse(event.body);

    if (!(await isAdmin(adminEmail))) {
      return responses.error(403, "No tienes permisos de administrador");
    }

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(email) },
      UpdateExpression: "SET #role = :role",
      ExpressionAttributeNames: { "#role": "role" },
      ExpressionAttributeValues: { ":role": "moderator" },
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Usuario ascendido a moderador", user: Attributes });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.removeModerator = async (event) => {
  try {
    const adminEmail = event.requestContext.authorizer.jwt.claims.email;
    const { email } = JSON.parse(event.body);

    if (!(await isAdmin(adminEmail))) {
      return responses.error(403, "No tienes permisos de administrador");
    }

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(email) },
      UpdateExpression: "SET #role = :role",
      ExpressionAttributeNames: { "#role": "role" },
      ExpressionAttributeValues: { ":role": "user" },
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Permisos de moderador revocados", user: Attributes });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.banUser = async (event) => {
  try {
    const adminEmail = event.requestContext.authorizer.jwt.claims.email;
    const { email } = JSON.parse(event.body);

    if (!(await isAdmin(adminEmail))) {
      return responses.error(403, "No tienes permisos de administrador");
    }

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(email) },
      UpdateExpression: "SET isBanned = :banned",
      ExpressionAttributeValues: { ":banned": true },
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Usuario baneado", user: Attributes });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.unbanUser = async (event) => {
  try {
    const adminEmail = event.requestContext.authorizer.jwt.claims.email;
    const { email } = JSON.parse(event.body);

    if (!(await isAdmin(adminEmail))) {
      return responses.error(403, "No tienes permisos de administrador");
    }

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(email) },
      UpdateExpression: "SET isBanned = :banned",
      ExpressionAttributeValues: { ":banned": false },
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Usuario desbaneado", user: Attributes });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
